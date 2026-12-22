import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { apiRequest } from "../api/request.ts";
import { Breadcrumbs, Card, PageHead } from "../components/Page.tsx";
import { Badge, Banner, ErrorState, Loading } from "../components/Feedback.tsx";
import { fromOrigin } from "../components/flows/EsignBoxes.tsx";
import { esignProblemText } from "../lib/esign.ts";
import { formatDate } from "../lib/format.ts";
import { useResource } from "../lib/useResource.ts";
import { useDocumentTitle } from "../lib/useDocumentTitle.ts";

// Signing (docs/architecture.md, E-signature): the agreements waiting for the person's signature, by the address they
// sign in with. On their turn, Esign's signing page opens here, framed, with a one-time code bound to Cap Table's
// origin; Esign tells this page when they signed, declined or closed it, and only messages from that frame at Esign's
// origin count. The e-mail telling a signer their turn came links here.

type Outcome = "signed" | "declined";
interface Opened { url: string; origin: string; task: api.SigningTask }

const UNAVAILABLE = "Can't open the signing page right now; try again in a few minutes.";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function SigningPage() {
  useDocumentTitle("Signing");
  const tasks = useResource((signal) => apiRequest(api.routes.listMySigning, { signal }), []);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ result: Outcome; task: api.SigningTask } | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const heading = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!opened) return;
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow || !fromOrigin(event, opened.origin) || !isRecord(event.data)) return;
      const data = event.data;
      if (data.type === "esign.signing.finished" && (data.outcome === "signed" || data.outcome === "declined")) {
        setOutcome({ result: data.outcome, task: opened.task });
        setOpened(null);
        tasks.reload();
      } else if (data.type === "esign.signing.cancel") {
        // Closed without signing: it opens again, with a new code.
        setOpened(null);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [opened]);
  // Back on the list (signed, declined or closed), the page's heading takes the focus the frame had.
  useEffect(() => { if (!opened) heading.current?.focus(); }, [opened]);

  const open = async (task: api.SigningTask) => {
    setProblem(null);
    setOutcome(null);
    setOpening(task.signatureRequestId);
    try {
      const view = await apiRequest(api.routes.openSigningView, { params: { id: task.signatureRequestId } });
      setOpened({ ...view, task });
    } catch (error) {
      setProblem(esignProblemText(error, UNAVAILABLE));
      // Signed meanwhile, or no longer theirs: the list says what is left.
      tasks.reload();
    } finally {
      setOpening(null);
    }
  };

  if (opened) {
    return (
      <section className="mx-auto flex w-full max-w-[1480px] min-w-0 flex-col gap-3 px-4 pt-6 pb-6 md:px-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-semibold tracking-tight">{opened.task.agreement}: {opened.task.documentName}</h1>
          <Button variant="outline" onClick={() => setOpened(null)}>Back to Signing</Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Signing through Esign, inside Cap Table. Esign e-mails you a code to confirm it's you; then fill in every box marked for you.
        </p>
        {/* Esign checks who frames its page: the code is bound to Cap Table's origin, which the frame's request names
            (strict-origin: some browsers report the framing page only through the referrer). */}
        <iframe ref={frame} title={`Esign's signing page for ${opened.task.agreement}`} src={opened.url} referrerPolicy="strict-origin" className="min-h-[75dvh] w-full rounded-md border" />
        <p className="text-xs text-muted-foreground">If the signing page stays blank, go back to Signing and open it again: each opening gets a new code.</p>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-[1480px] min-w-0 flex-col gap-4 px-4 pt-6 pb-14 md:px-8">
      <Breadcrumbs items={[["Home", "/"], ["Signing"]]} />
      <Card>
        <PageHead title={<span ref={heading} tabIndex={-1} className="outline-none">Signing</span>} sub="Agreements your company sent you to sign, at the address you sign in with." />
        {outcome ? (
          <Banner kind={outcome.result === "signed" ? "ok" : "info"} title={outcome.result === "signed" ? `You signed ${outcome.task.agreement}` : `You declined to sign ${outcome.task.agreement}`}>
            {outcome.result === "signed"
              ? "Thank you. Once everyone has signed, the signed documents are kept with your grant."
              : "The company is told. Contact them if that was a mistake."}
          </Banner>
        ) : null}
        {problem ? <Banner kind="danger" title="The signing page didn't open">{problem}</Banner> : null}
        {tasks.loading && !tasks.data ? <Loading label="Loading what waits for your signature…" /> : null}
        {tasks.error !== undefined && !tasks.data ? <ErrorState error={tasks.error} onRetry={tasks.reload} /> : null}
        {tasks.data ? (
          tasks.data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing waits for your signature. <Link className="font-medium underline underline-offset-4" to="/">Go to your home page</Link></p>
          ) : (
            <ul className="grid gap-3" aria-label="Agreements to sign">
              {tasks.data.items.map((task) => (
                <li key={task.signatureRequestId} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-4">
                  <div className="grid gap-1">
                    <p className="font-medium">{task.agreement}: {task.documentName}</p>
                    <p className="text-sm text-muted-foreground">
                      From {task.organization}, {task.party === "company" ? "for you to sign for the company" : "for you to sign"}, by {formatDate(task.signBy)}.
                    </p>
                  </div>
                  {task.turn === "yours" ? (
                    <Button onClick={() => void open(task)} disabled={opening !== null}>{opening === task.signatureRequestId ? "Opening…" : "Review and sign"}</Button>
                  ) : (
                    <Badge tone="grey" title="Someone signs before you: it opens here on your turn">Someone signs first</Badge>
                  )}
                </li>
              ))}
            </ul>
          )
        ) : null}
      </Card>
    </section>
  );
}

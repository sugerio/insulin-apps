import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api, archive } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { Progress } from "@/components/ui/progress.tsx";
import { apiRequest, saveBlob } from "../api/request.ts";
import { DismissButton, Modal } from "./Dialog.tsx";
import { DescriptionList } from "./DescriptionList.tsx";
import { Badge, Banner, ResourceView } from "./Feedback.tsx";
import { RadioCards, TextField } from "./Form.tsx";
import { useWorkspace } from "./OrgWorkspace.tsx";
import { Card } from "./Page.tsx";
import { useToast } from "./Toast.tsx";
import { describeError } from "../lib/errors.ts";
import { formatDate, plural } from "../lib/format.ts";
import { useResource } from "../lib/useResource.ts";

// The company archive (docs/using-cap-table.md, The company archive): System's card exports the company into a zip the
// browser builds, shows another admin's export (with End) and an arrival waiting for release; the first run's page
// restores a zip into the organization. The browser reads and writes the zip; the server never sees it whole.

interface Step {
  done: number;
  total: number;
  what: string;
}

const STEP_LABELS: Record<string, string> = {
  documents: "Reading documents",
  writing: "Writing records",
  "checking ids": "Checking ids",
  checking: "Checking the restored company",
};

/** A labelled bar for a long task, with its words in a polite status line (never focused). */
function TaskProgress({ label, step }: { label: string; step: Step | null }) {
  const value = step && step.total > 0 ? Math.round((step.done / step.total) * 100) : 0;
  const words = step ? (STEP_LABELS[step.what] ?? `Reading ${step.what.replaceAll("_", " ")}`) : "Starting…";
  return (
    <div className="flex w-full flex-col gap-1.5">
      <Progress aria-label={label} value={value} className="h-2" />
      <p className="text-xs text-muted-foreground" role="status">{words}{step && step.total > 0 ? ` · ${step.done} of ${step.total}` : ""}</p>
    </div>
  );
}

/** What stopped an export or a restore: the archive's own words (a damaged file, a refused plan), else the server's. */
function archiveProblem(error: unknown): string {
  const own = error instanceof archive.ArchiveError || error instanceof archive.ArchivePlanError || error instanceof archive.ArchiveRemapError;
  return own ? error.message : describeError(error);
}

/** The file name an export saves under: the company and the day. */
function archiveName(slug: string, at: number): string {
  return `${slug} archive ${new Date(at).toISOString().slice(0, 10)}.zip`;
}

/** Runs one export: the lease (renewed each minute), every table and document, the manifest, the end check, the download. */
async function exportArchive(orgId: string, slug: string, progress: (step: Step) => void): Promise<string> {
  const params = { orgId };
  const lease = await apiRequest(api.routes.startExport, { params });
  const auth = { leaseId: lease.leaseId, token: lease.token };
  const timer = window.setInterval(() => {
    void apiRequest(api.routes.renewExport, { params, body: auth }).catch(() => undefined);
  }, api.ARCHIVE_LIMITS.renewMs);
  try {
    const read = await archive.readCompany({
      rows: (table, after) => apiRequest(api.routes.exportRows, { params, body: { ...auth, table, after } }),
      document: async (id) => {
        const response = (await apiRequest(api.routes.exportDocument, { params: { orgId, id }, body: auth })) as unknown as Response;
        return new Uint8Array(await response.arrayBuffer());
      },
    }, (done, total, what) => progress({ done, total, what }));
    const exportedAt = Date.now();
    const built = archive.buildArchive({ source: "export", orgId, exportedAt, snapshot: lease.snapshot, read });
    const zip = archive.zipArchive(built.files);
    await apiRequest(api.routes.finishExport, { params, body: { ...auth, manifestSha256: built.manifestSha256 } });
    const name = archiveName(slug, exportedAt);
    saveBlob(new Blob([zip as Uint8Array<ArrayBuffer>], { type: "application/zip" }), name);
    return name;
  } catch (error) {
    // Lift the freeze now rather than in 10 minutes.
    await apiRequest(api.routes.endExport, { params, body: { leaseId: lease.leaseId } }).catch(() => undefined);
    throw error;
  } finally {
    window.clearInterval(timer);
  }
}

/** System › Company archive: export, another admin's export, and an arrival waiting for release. */
export function ArchiveCard() {
  const { orgId, org, format, reloadOrg } = useWorkspace();
  const toast = useToast();
  const status = useResource((signal) => apiRequest(api.routes.getArchiveStatus, { params: { orgId }, signal }), [orgId]);
  const [step, setStep] = useState<Step | null>(null);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const [deciding, setDeciding] = useState<"release" | "abandon" | null>(null);
  const run = async () => {
    setRunning(true);
    setProblem(null);
    setStep(null);
    try {
      const name = await exportArchive(orgId, org.slug, setStep);
      toast({ message: `Archive saved as ${name}` });
    } catch (error) {
      setProblem(archiveProblem(error));
    } finally {
      setRunning(false);
      status.reload();
      reloadOrg();
    }
  };
  const endOther = async (leaseId: string) => {
    setEnding(true);
    try {
      await apiRequest(api.routes.endExport, { params: { orgId }, body: { leaseId } });
      toast({ message: "Export ended" });
    } catch (error) {
      toast({ message: `Couldn't end the export. ${describeError(error)}` });
    } finally {
      setEnding(false);
      status.reload();
      reloadOrg();
    }
  };
  return (
    <Card
      id="archive"
      title="Company archive"
      right={<Button type="button" size="sm" variant="outline" disabled={running || !status.data || status.data.lease !== null || status.data.arrival?.status === "arrived"} onClick={() => void run()}>{running ? "Exporting…" : "Export the archive"}</Button>}
    >
      <ResourceView resource={status}>
        {(data) => (
          <div className="flex flex-col gap-3">
            <DescriptionList
              rows={[
                ["Last export", data.lastExportAt ? <>{format.dateTime(data.lastExportAt)}{data.exportDue ? <> <Badge tone="amber">Due</Badge></> : null}</> : <>None yet{data.exportDue ? <> <Badge tone="amber">Due</Badge></> : null}</>],
                ...(data.arrival ? [["Restored from an archive", data.arrival.status === "arrived"
                  ? <><Badge tone="amber">Waiting for release</Badge> {data.arrival.arrivedAt ? format.dateTime(data.arrival.arrivedAt) : null}</>
                  : <>Released{data.arrival.arrivedAt ? ` · arrived ${format.dateTime(data.arrival.arrivedAt)}` : ""}</>] as const] : []),
              ]}
            />
            <p className="text-sm text-muted-foreground">
              The archive is a zip file with every record and document of the company, made in this browser. While it is made, the company is
              frozen: nothing can be changed and no mail is sent. Keep it encrypted, as it holds everything; holders' tax ids and the Esign
              connection stay out of it. Restore one from the first-run page of an organization with no company, or, while this company
              holds nothing yet, <Link className="font-medium text-foreground underline underline-offset-4" to="/setup?start=archive">restore one here</Link>.
            </p>
            {running ? <TaskProgress label="Export progress" step={step} /> : null}
            {problem ? <Banner kind="danger" title="The export stopped">{problem} The freeze is lifted; export again.</Banner> : null}
            {data.lease && !running ? (
              <Banner
                kind="warn"
                title={data.lease.mine ? "Your export from another page is running" : "Another app admin is exporting"}
                action={<Button type="button" size="sm" variant="outline" disabled={ending} onClick={() => void endOther(data.lease!.leaseId)}>{ending ? "Ending…" : "End the export"}</Button>}
              >
                {data.lease.holder.name ?? data.lease.holder.email ?? "An app admin"} started it {format.dateTime(data.lease.startedAt)}. The company stays frozen
                until it ends, at the latest {format.dateTime(data.lease.expiresAt)} if its page was closed. Ending it stops that export.
              </Banner>
            ) : null}
            {data.arrival?.status === "arrived" ? (
              <Banner
                kind="warn"
                title="Check the restored company, then release it"
                action={(
                  <>
                    <Button type="button" size="sm" onClick={() => setDeciding("release")}>Release the company</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setDeciding("abandon")}>Abandon it</Button>
                  </>
                )}
              >
                The company was restored from an archive and is frozen until you release it: check its cap table, documents and holders first.
                Mail stays held after the release, until you turn the hold off under Mail. Abandoning it archives the restored company.
              </Banner>
            ) : null}
            {deciding && data.arrival ? (
              <TypedNameDialog
                mode={deciding}
                importId={data.arrival.importId}
                version={data.arrival.version}
                name={org.displayName}
                onClose={() => setDeciding(null)}
                onDone={() => { setDeciding(null); status.reload(); reloadOrg(); }}
              />
            ) : null}
          </div>
        )}
      </ResourceView>
    </Card>
  );
}

const DECISIONS = {
  release: { title: "Release the restored company", button: "Release", busy: "Releasing…", done: "Company released", danger: false },
  abandon: { title: "Abandon the restore", button: "Abandon", busy: "Abandoning…", done: "Restore abandoned", danger: true },
} as const;

/** Release or abandon an import, typing the company's name. */
export function TypedNameDialog({ mode, importId, version, name, onClose, onDone }: {
  mode: "release" | "abandon"; importId: string; version: number; name: string; onClose: () => void; onDone: () => void;
}) {
  const toast = useToast();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const text = DECISIONS[mode];
  const submit = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const route = mode === "release" ? api.routes.releaseArchiveImport : api.routes.abandonArchiveImport;
      await apiRequest(route, { params: { importId }, body: { version, confirmation: typed } });
      toast({ message: text.done });
      onDone();
    } catch (error) {
      setProblem(describeError(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={text.title}
      onClose={onClose}
      dismissible={!busy}
      footer={(
        <>
          <DismissButton onClick={onClose} disabled={busy}>Cancel</DismissButton>
          <Button type="button" variant={text.danger ? "destructive" : "default"} disabled={busy || typed.trim() !== name.trim()} onClick={() => void submit()}>{busy ? text.busy : text.button}</Button>
        </>
      )}
    >
      <p className="text-sm">
        {mode === "release"
          ? "Releasing ends the restore's freeze: the company's records can be changed again and due items resume. It can't be abandoned afterwards."
          : "Abandoning archives the restored company with everything written so far. A new restore of the same archive then gives it new ids."}
      </p>
      <TextField label={`Type ${name} to confirm`} value={typed} onChange={setTyped} disabled={busy} />
      {problem ? <p className="text-sm font-medium text-destructive" role="alert">{problem}</p> : null}
    </Modal>
  );
}

const importClient: archive.ImportClient = {
  open: async () => (await apiRequest(api.routes.getOpenArchiveImport, {})).import,
  preflight: async (table, ids) => (await apiRequest(api.routes.preflightArchiveImport, { body: { table, ids } })).collisions,
  create: (request) => apiRequest(api.routes.createArchiveImport, { body: request }),
  step: async (importId, step) => (await apiRequest(api.routes.writeArchiveStep, { params: { importId }, body: step })).stepsDone,
  document: async (importId, id, sha256, bytes) => (await apiRequest(api.routes.putArchiveDocument, {
    params: { importId, id },
    headers: { "content-type": "application/octet-stream", "x-content-sha256": sha256 },
    body: bytes,
  })).missingDocuments,
  finish: (importId) => apiRequest(api.routes.finishArchiveImport, { params: { importId } }),
};

interface Picked {
  name: string;
  contents: archive.ArchiveContents;
}

/**
 * The first run's restore: pick the zip, see what it holds, choose the ids, then the import runs to its arrival. An
 * open import (a page closed mid-way) continues once the same file is picked again, or is abandoned.
 */
export function RestoreArchive({ onArrived }: { onArrived: (orgId: string) => void }) {
  const open = useResource((signal) => apiRequest(api.routes.getOpenArchiveImport, { signal }), []);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [reading, setReading] = useState(false);
  const [idMode, setIdMode] = useState<"keep" | "remap">("keep");
  const [step, setStep] = useState<Step | null>(null);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [found, setFound] = useState<api.ArchiveImport | null>(null);
  const [abandoning, setAbandoning] = useState<api.ArchiveImport | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const choose = async (file: File | undefined) => {
    setPicked(null);
    setProblem(null);
    setFound(null);
    if (!file) return;
    setReading(true);
    try {
      const contents = await archive.readArchive(new Uint8Array(await file.arrayBuffer()));
      if (mounted.current) setPicked({ name: file.name, contents });
    } catch (error) {
      if (mounted.current) setProblem(error instanceof archive.ArchiveError ? error.message : "Couldn't read the file: it isn't a Cap Table archive, or it is damaged.");
    } finally {
      if (mounted.current) setReading(false);
    }
  };

  const start = async (current: api.ArchiveImport | null) => {
    if (!picked) return;
    setRunning(true);
    setProblem(null);
    setFound(null);
    try {
      const mode = current?.idMode ?? idMode;
      const attemptAt = current && mode === "remap" ? archive.remapAttemptOf(current.orgId) : Date.now();
      const prepared = archive.prepareImport(picked.contents, mode, attemptAt);
      const done = await archive.runImport(importClient, prepared, current, (done, total, what) => setStep({ done, total, what }));
      if (done.status === "arrived") onArrived(done.orgId);
      else setFound(done);
    } catch (error) {
      if (error instanceof archive.ArchiveIdsTakenError) setIdMode("remap");
      setProblem(archiveProblem(error));
    } finally {
      setRunning(false);
      open.reload();
    }
  };

  const manifest = picked?.contents.manifest;
  const company = picked?.contents.tables.orgs?.[0];
  return (
    <ResourceView resource={open}>
      {({ import: current }) => (
        <div className="flex w-full flex-col gap-4">
          {current ? (
            <Banner
              kind="warn"
              title={`A restore of ${current.displayName} is open`}
              action={<Button type="button" size="sm" variant="outline" disabled={running} onClick={() => setAbandoning(current)}>Abandon it</Button>}
            >
              {current.stepsDone} of {plural(current.stepCount, "step")} written{current.missingDocuments.length ? `, ${plural(current.missingDocuments.length, "document")} still to send` : ""}.
              Pick the same archive file to continue, or abandon it to start again.
            </Banner>
          ) : null}
          <label className="flex flex-col gap-1 text-sm font-medium">
            Archive file
            <input type="file" accept=".zip,application/zip" disabled={running || reading} className="text-sm font-normal" onChange={(event) => void choose(event.target.files?.[0])} />
          </label>
          {reading ? <p className="text-sm text-muted-foreground" role="status">Reading and checking the archive…</p> : null}
          {picked && manifest ? (
            <Card title={String(company?.display_name ?? "The archive's company")}>
              <DescriptionList
                rows={[
                  ["File", picked.name],
                  ["Exported", `${formatDate(new Date(manifest.exportedAt).toISOString().slice(0, 10))} · ${manifest.source === "export" ? "from Cap Table" : "from the earlier Cap Table"}`],
                  ["Holds", `${plural(manifest.tables.stakeholders?.rows ?? 0, "stakeholder")} · ${plural(manifest.tables.securities?.rows ?? 0, "security", "securities")} · ${plural(manifest.documents.length, "document")} · ledger at seq ${manifest.ledger.seq}`],
                ]}
              />
            </Card>
          ) : null}
          {picked && !current && manifest?.source === "export" ? (
            <RadioCards
              label="Ids"
              value={idMode}
              onChange={(value) => setIdMode(value as "keep" | "remap")}
              options={[
                { value: "keep", label: "Keep the archive's ids", sub: "For a restore into a database the company isn't in: links and references stay as they were." },
                { value: "remap", label: "Give it new ids", sub: "For a restore beside the company it came from, or after an abandoned restore of it." },
              ]}
            />
          ) : null}
          {running ? <TaskProgress label="Restore progress" step={step} /> : null}
          {problem ? <Banner kind="danger" title="The restore stopped">{problem}</Banner> : null}
          {found ? (
            <Banner kind="danger" title="The restored company differs from the archive">
              <ul className="list-disc pl-5">{found.finish?.problems.slice(0, 10).map((item) => <li key={item}>{item}</li>)}</ul>
              Abandon this restore; nothing in it is used.
            </Banner>
          ) : null}
          <Button type="button" disabled={!picked || running || reading} onClick={() => void start(current)}>
            {running ? "Restoring…" : current ? "Continue the restore" : "Restore the company"}
          </Button>
          {abandoning ? (
            <TypedNameDialog
              mode="abandon"
              importId={abandoning.id}
              version={abandoning.version}
              name={abandoning.displayName}
              onClose={() => setAbandoning(null)}
              onDone={() => { setAbandoning(null); setFound(null); setProblem(null); open.reload(); }}
            />
          ) : null}
        </div>
      )}
    </ResourceView>
  );
}

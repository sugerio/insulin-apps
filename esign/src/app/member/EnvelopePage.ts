// One envelope: its signers in order and where each stands, the audit trail, who sees it (its owner and the people it
// is shared with) and the member's own tags; for its editors, admins and owner, voiding it and emailing the active
// signer's invitation again. Esign is the signing product here, not a host: signers reach their
// page from the invitation in their email, never from this page. A completed envelope downloads the signed PDF with its
// certificate at a click, and shows the certificate of completion in a dialog.
import React, { useEffect, useState } from 'react'
import { ArrowLeft, Ban, Download, FileCheck2, FilePlus2, Mail } from 'lucide-react'
import { Button } from '../components/ui/button.ts'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card.ts'
import { Dialog, DialogFooter } from '../components/ui/dialog.ts'
import { Label } from '../components/ui/label.ts'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table.ts'
import { Textarea } from '../components/ui/textarea.ts'
import { AUDIT_LABELS, CompletionCertificate } from '../ui/CompletionCertificate.ts'
import { changedPerson } from '../lib/recipient-history.ts'
import { allows, api, apiJson, canManage, dateTime, describeError, ownerName, saveSignedPdf, taskLabel, type AuditEvent, type Envelope, type Me, type Task } from './api.ts'
import { Notice, PageHeader, StatusBadge } from './parts.ts'
import { Link, navigate } from './router.ts'
import { SaveAsTemplateDialog } from './SaveAsTemplateDialog.ts'
import { SharePanel } from './SharePanel.ts'
import { TagsField } from './TagsField.ts'

const h = React.createElement
type Certificate = Parameters<typeof CompletionCertificate>[0]['certificate']
const POLL_MS = 3000
/** For a change of signer, who replaced the signer the row names. */
const replacedBy = (event: AuditEvent): string | null => {
  const to = event.type === 'RECIPIENT_CHANGED' ? changedPerson(event.detail?.to) : null
  return to ? `Replaced by ${to.name} (${to.email})` : null
}
const OPEN = new Set(['IN_PROGRESS', 'FINALIZING'])

export function EnvelopePage({ me, id }: { me: Me; id: string }) {
  const [envelope, setEnvelope] = useState<Envelope | null>(null)
  // Changing it takes an editor's role in it, besides managing in Esign.
  const manage = canManage(me) && allows(envelope?.myRole, 'editor')
  const [audit, setAudit] = useState<AuditEvent[]>([])
  const [message, setMessage] = useState({ text: '', error: false })
  const [busy, setBusy] = useState(false)
  const [voiding, setVoiding] = useState(false)
  const [reason, setReason] = useState('')
  const [certificate, setCertificate] = useState<Certificate | null>(null)
  const [savingTemplate, setSavingTemplate] = useState(false)
  // Sent from Upload and send with "Also save as a template": the template it made, or that it failed.
  const [savedTemplate] = useState(() => { try { return new URLSearchParams(window.location.search).get('savedAsTemplate') ?? '' } catch { return '' } })

  async function refresh() {
    const [data, trail] = await Promise.all([
      apiJson<Envelope>(`/api/envelopes/${id}`),
      apiJson<{ events: AuditEvent[] }>(`/api/envelopes/${id}/audit`).catch(() => ({ events: [] })),
    ])
    // A draft opens where its editors finish and send it; others see it here, not yet sent.
    if (data.status === 'DRAFT' && canManage(me) && allows(data.myRole, 'editor')) { navigate(`${data.templateId ? '/envelopes/new' : '/envelopes/send'}?draft=${id}`, { replace: true }); return data }
    setEnvelope(data)
    setAudit(trail.events)
    return data
  }
  async function run(work: () => Promise<void>) {
    setBusy(true)
    setMessage({ text: '', error: false })
    try { await work() } catch (error) { setMessage({ text: describeError(error), error: true }) } finally { setBusy(false) }
  }
  useEffect(() => { void run(async () => { await refresh() }) }, [id])
  // While the envelope is open, follow it: signing advances it in the background.
  useEffect(() => {
    if (!envelope || !OPEN.has(envelope.status)) return
    const timer = setInterval(() => { refresh().catch(() => {}) }, POLL_MS)
    return () => clearInterval(timer)
  }, [envelope?.id, envelope?.status])

  // A new link to the invited signer (the old one stops working).
  function resendInvitation(task: Task) {
    void run(async () => {
      // 204, no body.
      await api(`/api/envelopes/${id}/tasks/${task.id}/invitation`, { method: 'POST' })
      await refresh()
      setMessage({ text: `The invitation was emailed again to ${task.recipientEmail}. The earlier link no longer works.`, error: false })
    })
  }
  function voidEnvelope() {
    void run(async () => {
      await api(`/api/envelopes/${id}/void`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(reason.trim() ? { reason: reason.trim() } : {}) })
      setVoiding(false)
      setReason('')
      await refresh()
      setMessage({ text: 'The envelope is voided. Nobody can sign it any more.', error: false })
    })
  }
  function saveTags(tags: string[]) {
    const before = envelope?.tags
    setEnvelope((old) => old && { ...old, tags })
    // Refused, the tags are shown as they were: only what was saved stays.
    void run(async () => {
      try { await apiJson(`/api/envelopes/${id}/tags`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tags }) }) } catch (error) { setEnvelope((old) => old && { ...old, tags: before }); throw error }
    })
  }
  function downloadPdf() {
    void run(async () => {
      await saveSignedPdf(id)
    })
  }
  function showCertificate() {
    void run(async () => { setCertificate(await apiJson<Certificate>(`/api/envelopes/${id}/certificate`)) })
  }

  const back = h(Link, { to: '/', className: 'inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground' }, h(ArrowLeft, { className: 'size-4', 'aria-hidden': true }), 'All envelopes')
  if (!envelope) return h('div', { className: 'flex flex-col gap-4' }, back, message.text ? h(Notice, { message: message.text, error: message.error }) : h('p', { role: 'status', className: 'text-sm text-muted-foreground' }, 'Loading the envelope…'))

  const completed = envelope.status === 'COMPLETED'
  return h('div', { className: 'flex flex-col gap-6' },
    back,
    h(PageHeader, {
      title: envelope.documentName ?? 'Envelope',
      description: h('span', { className: 'flex flex-wrap items-center gap-2' }, h(StatusBadge, { status: envelope.status }), h('span', { className: 'font-mono text-xs' }, envelope.id), envelope.createdAt ? h('span', null, `Created ${dateTime(envelope.createdAt)}`) : null, envelope.owner ? h('span', null, `Owner: ${ownerName(envelope.owner, me)}`) : null),
      actions: [
        completed ? h(Button, { key: 'pdf', variant: 'outline', disabled: busy, onClick: downloadPdf }, h(Download, { 'aria-hidden': true }), 'Signed PDF with certificate') : null,
        completed ? h(Button, { key: 'cert', variant: 'outline', disabled: busy, onClick: showCertificate }, h(FileCheck2, { 'aria-hidden': true }), 'Certificate of completion') : null,
        // An envelope whose document was uploaded with it: a template of it, to send again.
        canManage(me) && envelope.templateId === null && envelope.status !== 'DRAFT' ? h(Button, { key: 'template', variant: 'outline', onClick: () => setSavingTemplate(true) }, h(FilePlus2, { 'aria-hidden': true }), 'Save as template') : null,
        manage && envelope.status === 'IN_PROGRESS' ? h(Button, { key: 'void', variant: 'outline', className: 'text-destructive hover:bg-destructive/10 hover:text-destructive', disabled: busy, onClick: () => setVoiding(true) }, h(Ban, { 'aria-hidden': true }), 'Void envelope') : null,
      ],
    }),
    h(Notice, { message: message.text, error: message.error }),
    savedTemplate === 'failed' ? h(Notice, { message: 'It was sent, but not saved as a template: choose Save as template to try again.', error: true })
      : savedTemplate ? h('p', { role: 'status', className: 'text-sm' }, 'Sent, and saved as a ', h(Link, { to: `/templates/${savedTemplate}`, className: 'font-medium underline underline-offset-4' }, 'template'), ' to send again.') : null,
    h(SaveAsTemplateDialog, { open: savingTemplate, envelopeId: envelope.id, documentName: envelope.documentName, signers: envelope.tasks.map((t) => ({ role: t.role, name: t.recipientName, email: t.recipientEmail })), onClose: () => setSavingTemplate(false) }),
    voiding ? h(Card, { 'aria-label': 'Void envelope' },
      h(CardHeader, null, h(CardTitle, null, 'Void this envelope?'), h(CardDescription, null, 'Signers who haven\'t signed can no longer open, verify or sign it. This can\'t be undone.')),
      h(CardContent, { className: 'flex flex-col gap-3' },
        h(Label, { htmlFor: 'void-reason' }, 'Reason (optional, kept in the audit trail)'),
        h(Textarea, { id: 'void-reason', maxLength: 500, value: reason, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setReason(e.target.value) }),
        h('div', { className: 'flex gap-2' },
          h(Button, { variant: 'destructive', disabled: busy, onClick: voidEnvelope }, 'Void envelope'),
          h(Button, { variant: 'outline', disabled: busy, onClick: () => { setVoiding(false); setReason('') } }, 'Keep it')))) : null,
    h(Card, null,
      h(CardHeader, null, h(CardTitle, null, h('h2', null, 'Signers')), h(CardDescription, null, 'They sign in this order; each one is asked when the one before has signed.')),
      h(CardContent, null, h(Table, { 'aria-label': 'Signers' },
        h(TableHeader, null, h(TableRow, null, h(TableHead, null, '#'), h(TableHead, null, 'Signer'), h(TableHead, null, 'Role'), h(TableHead, null, 'Status'), manage ? h(TableHead, null, h('span', { className: 'sr-only' }, 'Actions')) : null)),
        h(TableBody, null, ...envelope.tasks.map((task) => h(TableRow, { key: task.id },
          h(TableCell, null, String(task.routingOrder)),
          h(TableCell, { className: 'whitespace-normal' }, h('div', { className: 'font-medium' }, task.recipientName), h('div', { className: 'text-xs text-muted-foreground' }, task.recipientEmail)),
          h(TableCell, null, task.role),
          h(TableCell, { className: 'whitespace-normal' }, taskLabel(task.status),
            task.delivery === 'email' ? h('div', { className: 'text-xs text-muted-foreground' }, task.invitedAt ? `Invited by email ${dateTime(task.invitedAt)}` : task.status === 'ACTIVE' ? 'Invitation not sent yet' : 'Invited by email when it is their turn')
              : h('div', { className: 'text-xs text-muted-foreground' }, 'Signs in the sender\'s own system'),
            task.openedAt ? h('div', { className: 'text-xs text-muted-foreground' }, `Opened ${dateTime(task.openedAt)}`) : null,
            task.expiresAt && task.status === 'ACTIVE' ? h('div', { className: 'text-xs text-muted-foreground' }, `Deadline ${dateTime(task.expiresAt)}`) : null),
          manage ? h(TableCell, { className: 'text-right' }, task.status === 'ACTIVE' && envelope.status === 'IN_PROGRESS'
            ? h('div', { className: 'flex flex-wrap justify-end gap-2' },
              task.delivery === 'email' ? h(Button, { size: 'sm', variant: 'outline', disabled: busy, onClick: () => resendInvitation(task) }, h(Mail, { 'aria-hidden': true }), 'Resend invitation') : null) : null) : null)))))),
    envelope.metadata && Object.keys(envelope.metadata).length ? h(Card, null,
      h(CardHeader, null, h(CardTitle, null, h('h2', null, 'Metadata')), h(CardDescription, null, 'Labels the sender\'s system gave this envelope. Esign keeps them as given; they are not part of the signed evidence.')),
      h(CardContent, null, h('dl', { 'aria-label': 'Metadata', className: 'grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]' },
        ...Object.entries(envelope.metadata).flatMap(([key, value]) => [
          h('dt', { key: `k-${key}`, className: 'font-mono text-xs text-muted-foreground' }, key),
          h('dd', { key: `v-${key}`, className: 'break-all' }, value)])))) : null,
    h(Card, { 'aria-label': 'Sharing' },
      h(CardHeader, null, h(CardTitle, null, h('h2', null, 'Who sees it')), h(CardDescription, null, 'Its owner, the people it is shared with and, when it is shared with everyone, everyone in your organization.')),
      h(CardContent, { className: 'flex flex-col gap-6' },
        h(SharePanel, { kind: 'envelopes', id, me, onLeft: () => navigate('/envelopes') }),
        h(TagsField, { id: 'envelope-tags', value: envelope.tags ?? [], onChange: saveTags }))),
    h(Card, null,
      h(CardHeader, null, h(CardTitle, null, h('h2', null, 'Audit trail')), h(CardDescription, null, 'What happened, when and from where, as recorded.')),
      h(CardContent, null, audit.length === 0 ? h('p', { className: 'text-sm text-muted-foreground' }, 'Nothing recorded yet.')
        : h(Table, { 'aria-label': 'Audit trail' },
          h(TableHeader, null, h(TableRow, null, h(TableHead, null, 'Time'), h(TableHead, null, 'Event'), h(TableHead, null, 'Signer'), h(TableHead, null, 'IP address'))),
          h(TableBody, null, ...audit.map((event, i) => h(TableRow, { key: i },
            h(TableCell, { className: 'text-muted-foreground' }, dateTime(event.at)),
            h(TableCell, { className: 'whitespace-normal' }, AUDIT_LABELS[event.type] ?? event.type, replacedBy(event) ? h('div', { className: 'text-xs text-muted-foreground' }, replacedBy(event)) : null, typeof event.detail?.reason === 'string' ? h('div', { className: 'text-xs text-muted-foreground' }, `Reason: ${event.detail.reason}`) : null),
            h(TableCell, null, event.recipient?.name ?? ''),
            h(TableCell, { className: 'font-mono text-xs' }, event.ip ?? ''))))))),
    // The certificate over the page, as it is in the signed PDF; its own card's frame is the dialog's.
    h(Dialog, { open: !!certificate && completed, onOpenChange: (open) => { if (!open) setCertificate(null) }, label: 'Certificate of completion', className: 'sm:max-w-3xl' },
      certificate ? [
        h('div', { key: 'certificate', className: '[&>section]:border-0 [&>section]:p-0 [&>section]:shadow-none' }, h(CompletionCertificate, { certificate })),
        h(DialogFooter, { key: 'footer' },
          h(Button, { variant: 'outline', disabled: busy, onClick: downloadPdf }, h(Download, { 'aria-hidden': true }), 'Signed PDF with certificate'),
          h(Button, { onClick: () => setCertificate(null) }, 'Close')),
      ] : null))
}

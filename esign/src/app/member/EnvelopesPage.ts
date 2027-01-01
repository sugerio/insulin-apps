// Envelopes: those the member owns or that are shared with them, newest first. Each row names its document and whom it
// is to, shows where it stands (out for signature: how many have signed and whose turn it is; else its status), its
// owner and when it last changed, and one action that fits its state (Resend to the signer whose turn it is, Download a
// completed one's signed PDF, else View), with the rest in its ⋯ menu (Void, Tags, Share). Above the list: a search (the
// document, a signer's name or email, an envelope id), Date, Status, Sender
// (theirs, or shared with them), Quick views (waiting for others, expiring soon) and Tags (the member's own, picked from
// those they use), each shown
// as a chip that removes it, and Clear all; below it, pages. Those who manage start new ones from New envelope: from a
// template, or a PDF of their own (Upload and send).
import React, { useEffect, useRef, useState } from 'react'
import { Ban, CalendarClock, ChevronDown, Download, Ellipsis, Eye, FilePlus2, FileText, Mail, Pencil, Plus, Tag, Trash2, Upload, Users } from 'lucide-react'
import { Button, buttonVariants } from '../components/ui/button.ts'
import { Card, CardContent } from '../components/ui/card.ts'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog.ts'
import { DropdownMenu, type MenuItem } from '../components/ui/dropdown-menu.ts'
import { Label } from '../components/ui/label.ts'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table.ts'
import { Textarea } from '../components/ui/textarea.ts'
import { allows, api, apiJson, canManage, dateTime, describeError, envelopesPath, listPath, ownerName, saveSignedPdf, statusLabel, taskLabel, type EnvelopeSummary, type Me, type Scope } from './api.ts'
import { dateLabels, DATES, FilterButton, FilterChips, Pager, SearchBox, SENDERS, sinceOf, TagsFilter, toggled, useMyTags, usePages, type Chip } from './ListFilters.ts'
import { Notice, PageHeader, StatusBadge } from './parts.ts'
import { Link, navigate } from './router.ts'
import { SaveAsTemplateDialog } from './SaveAsTemplateDialog.ts'
import { sendErrorText, sendTime, sendWaitingText } from './SendLater.ts'
import { SharePanel } from './SharePanel.ts'
import { TagList, TagsField } from './TagsField.ts'

const h = React.createElement
/** The Status filter, from the address: out for signature includes the seconds an envelope spends finishing. */
const STATUSES: Record<string, { label: string; query: string }> = {
  DRAFT: { label: 'Draft', query: 'DRAFT' }, IN_PROGRESS: { label: 'In progress', query: 'IN_PROGRESS,FINALIZING' }, COMPLETED: { label: 'Completed', query: 'COMPLETED' },
  DECLINED: { label: 'Declined', query: 'DECLINED' }, VOIDED: { label: 'Voided', query: 'VOIDED' }, EXPIRED: { label: 'Expired', query: 'EXPIRED' },
}
/** Without a Status filter, the list is of every envelope, drafts with them (the API leaves drafts out unless asked). */
const EVERY_STATUS = 'DRAFT,IN_PROGRESS,FINALIZING,COMPLETED,DECLINED,VOIDED,EXPIRED'
const VIEWS: Record<string, string> = { waiting: 'Waiting for others', expiring: 'Expiring soon' }

type Filters = { q: string; date: string; scope: Scope; view: string; tags: string[] }
const NONE: Filters = { q: '', date: '', scope: '', view: '', tags: [] }
type Open = { kind: 'void' | 'tags' | 'share' | 'template'; envelope: EnvelopeSummary }

/** Where an envelope stands: out for signature, a bar of how many have signed and whose turn it is; else its status. */
function Progress({ envelope }: { envelope: EnvelopeSummary }) {
  // A draft to be sent later says when, or why it wasn't sent then (SendLater.ts).
  if (envelope.status === 'DRAFT' && (envelope.sendAt || envelope.sendError)) {
    return h('div', { className: 'flex flex-col items-start gap-1' }, h(StatusBadge, { status: envelope.status }),
      envelope.sendAt && envelope.sendWaiting ? h('span', { className: 'inline-flex items-center gap-1 text-xs text-muted-foreground', title: sendWaitingText(envelope.sendWaiting) }, h(CalendarClock, { className: 'size-3.5', 'aria-hidden': true }), `Waiting since ${sendTime(envelope.sendAt)}: Insulin Apps is confirming your organization`)
      : envelope.sendAt ? h('span', { className: 'inline-flex items-center gap-1 text-xs text-muted-foreground' }, h(CalendarClock, { className: 'size-3.5', 'aria-hidden': true }), `Sends ${sendTime(envelope.sendAt)}`)
        : h('span', { className: 'text-xs text-destructive' }, `Not sent: ${sendErrorText(envelope.sendError!)}`))
  }
  if (envelope.status !== 'IN_PROGRESS' && envelope.status !== 'FINALIZING') return h(StatusBadge, { status: envelope.status })
  const finishing = envelope.status === 'FINALIZING'
  const { signed, total } = envelope.progress ?? { signed: 0, total: 0 }
  const percent = finishing ? 100 : total ? Math.max(3, Math.round((signed / total) * 100)) : 3
  const order = (envelope.signers ?? []).map((s, i) => `${i + 1}. ${s.name} (${s.email}): ${taskLabel(s.status)}`).join('\n')
  return h('div', { className: 'flex w-48 flex-col gap-1.5' },
    h('div', { role: 'progressbar', 'aria-label': 'Signed', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': finishing ? total : signed, className: 'h-1.5 w-full overflow-hidden rounded-full bg-muted' },
      h('div', { className: 'h-full rounded-full bg-primary', style: { width: `${percent}%` } })),
    // A long name is cut short with an ellipsis inside the box; the text stays whole for screen readers, and the title
    // lists every signer in full.
    h('span', { title: order, className: 'w-fit max-w-full cursor-help truncate text-sm underline decoration-dotted underline-offset-4' },
      finishing ? 'Finishing' : envelope.current ? `Waiting for ${envelope.current.name}` : statusLabel(envelope.status)),
    h('span', { className: 'text-xs text-muted-foreground' }, `${finishing ? total : signed} of ${total} signed`))
}

/** `status` comes from the address (`/envelopes?status=completed`), so the navigation's status items and the filter agree. */
export function EnvelopesPage({ me, status = '' }: { me: Me; status?: string }) {
  const manage = canManage(me)
  const [envelopes, setEnvelopes] = useState<EnvelopeSummary[] | null>(null)
  const [message, setMessage] = useState({ text: '', error: false })
  const [busy, setBusy] = useState(false)
  const [filters, setFilters] = useState<Filters>(NONE)
  const [myTags, reloadTags] = useMyTags()
  const [pageSize, setPageSize] = useState(25)
  const pager = usePages()
  const [opened, setOpened] = useState<Open | null>(null)
  const [reason, setReason] = useState('')
  const latest = useRef(0)
  const statusKey = status === 'FINALIZING' ? 'IN_PROGRESS' : status

  /** Loads a page: `at.cursor`, else (no argument) the page being shown again. */
  async function load(at: { cursor: string | undefined } = { cursor: pager.cursor }) {
    const ask = ++latest.current
    try {
      const data = await apiJson<{ envelopes: EnvelopeSummary[]; next?: string }>(listPath('/api/envelopes', {
        status: STATUSES[statusKey]?.query ?? EVERY_STATUS, scope: filters.scope, tags: filters.tags, q: filters.q, view: filters.view,
        ...sinceOf(filters.date), limit: pageSize, cursor: at.cursor,
      }))
      if (ask !== latest.current) return
      setEnvelopes(data.envelopes)
      pager.setNext(data.next)
    } catch (error) { if (ask === latest.current) setMessage({ text: describeError(error), error: true }) }
  }
  // A new filter or page size starts again on page 1.
  useEffect(() => { pager.reset(); setEnvelopes(null); void load({ cursor: undefined }) }, [statusKey, filters.q, filters.date, filters.scope, filters.view, filters.tags.join('\n'), pageSize])

  function set(change: Partial<Filters>) { setFilters((f) => ({ ...f, ...change })) }
  function clearAll() { setFilters(NONE); if (status) navigate(envelopesPath('')) }
  function turn(to: 'next' | 'previous') {
    const at = pager.turn(to)
    if (!at) return
    setEnvelopes(null)
    void load(at)
  }
  async function run(work: () => Promise<void>) {
    setBusy(true)
    setMessage({ text: '', error: false })
    try { await work() } catch (error) { setMessage({ text: describeError(error), error: true }) } finally { setBusy(false) }
  }

  const name = (e: EnvelopeSummary) => e.documentName || 'Untitled document'
  function resend(e: EnvelopeSummary) {
    if (!e.current) return
    const to = e.current
    void run(async () => {
      // 204, no body.
      await api(`/api/envelopes/${e.id}/tasks/${to.taskId}/invitation`, { method: 'POST' })
      await load()
      setMessage({ text: `The invitation was emailed again to ${to.email}. The earlier link no longer works.`, error: false })
    })
  }
  function download(e: EnvelopeSummary) {
    void run(async () => {
      await saveSignedPdf(e.id)
    })
  }
  function voidEnvelope(e: EnvelopeSummary) {
    void run(async () => {
      await api(`/api/envelopes/${e.id}/void`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(reason.trim() ? { reason: reason.trim() } : {}) })
      setOpened(null)
      setReason('')
      await load()
      setMessage({ text: e.status === 'DRAFT' ? `The draft ${name(e)} is discarded.` : `${name(e)} is voided. Nobody can sign it any more.`, error: false })
    })
  }
  function saveTags(e: EnvelopeSummary, tags: string[]) {
    const show = (shown: string[] | undefined) => {
      setEnvelopes((old) => old?.map((x) => x.id === e.id ? { ...x, tags: shown } : x) ?? null)
      setOpened((o) => o && { ...o, envelope: { ...o.envelope, tags: shown } })
    }
    show(tags)
    // Refused, the tags are shown as they were: only what was saved stays.
    void run(async () => {
      try { await apiJson(`/api/envelopes/${e.id}/tags`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tags }) }) } catch (error) { show(e.tags); throw error }
      reloadTags()
    })
  }

  /** The one action that fits the envelope's state, for those its role allows. */
  const canResend = (e: EnvelopeSummary) => manage && allows(e.myRole, 'editor') && e.status === 'IN_PROGRESS' && e.current?.delivery === 'email'
  function primary(e: EnvelopeSummary) {
    // A draft: finish and send it.
    if (e.status === 'DRAFT' && manage && allows(e.myRole, 'editor')) return h(Link, { to: `${e.templateId ? '/envelopes/new' : '/envelopes/send'}?draft=${e.id}`, className: buttonVariants({ size: 'sm', variant: 'outline' }) }, h(Pencil, { 'aria-hidden': true }), 'Continue')
    if (canResend(e)) return h(Button, { size: 'sm', variant: 'outline', disabled: busy, onClick: () => resend(e) }, h(Mail, { 'aria-hidden': true }), 'Resend')
    if (e.status === 'COMPLETED') return h(Button, { size: 'sm', variant: 'outline', disabled: busy, onClick: () => download(e) }, h(Download, { 'aria-hidden': true }), 'Download')
    return h(Link, { to: `/envelopes/${e.id}`, className: buttonVariants({ size: 'sm', variant: 'outline' }) }, h(Eye, { 'aria-hidden': true }), 'View')
  }
  function menu(e: EnvelopeSummary): MenuItem[] {
    const items: (MenuItem | false)[] = [
      { label: 'View', icon: Eye, onSelect: () => navigate(`/envelopes/${e.id}`) },
      manage && allows(e.myRole, 'editor') && e.status === 'IN_PROGRESS' && { label: 'Void', icon: Ban, destructive: true, onSelect: () => { setReason(''); setOpened({ kind: 'void', envelope: e }) } },
      manage && allows(e.myRole, 'editor') && e.status === 'DRAFT' && { label: 'Discard', icon: Trash2, destructive: true, onSelect: () => { setReason(''); setOpened({ kind: 'void', envelope: e }) } },
      { label: 'Tags', icon: Tag, onSelect: () => setOpened({ kind: 'tags', envelope: e }) },
      manage && allows(e.myRole, 'admin') && { label: 'Share', icon: Users, onSelect: () => setOpened({ kind: 'share', envelope: e }) },
      manage && e.templateId === null && e.status !== 'DRAFT' && { label: 'Save as template', icon: FilePlus2, onSelect: () => setOpened({ kind: 'template', envelope: e }) },
    ]
    return items.filter((item): item is MenuItem => !!item)
  }

  const chips: Chip[] = [
    ...(filters.q ? [{ label: `Search: ${filters.q}`, clear: () => set({ q: '' }) }] : []),
    ...(filters.date ? [{ label: `Date: ${DATES[filters.date]!.label}`, clear: () => set({ date: '' }) }] : []),
    ...(STATUSES[statusKey] ? [{ label: `Status: ${STATUSES[statusKey]!.label}`, clear: () => navigate(envelopesPath('')) }] : []),
    ...(filters.scope ? [{ label: `Sender: ${SENDERS[filters.scope]}`, clear: () => set({ scope: '' }) }] : []),
    ...(filters.view ? [{ label: `Quick view: ${VIEWS[filters.view]}`, clear: () => set({ view: '' }) }] : []),
    ...filters.tags.map((tag) => ({ label: `Tag: ${tag}`, clear: () => set({ tags: toggled(filters.tags, tag) }) })),
  ]
  const current = opened?.envelope

  return h('div', { className: 'flex flex-col gap-6' },
    h(PageHeader, {
      title: 'Envelopes',
      description: 'Documents sent for signature that are yours or shared with you, newest first.',
      actions: manage ? [
        // One button, two ways to start: a template's document, or a PDF of the sender's own.
        h(DropdownMenu, {
          key: 'new', label: 'New envelope', items: [
            { label: 'From a template', icon: FileText, onSelect: () => navigate('/envelopes/new') },
            { label: 'Upload and send', icon: Upload, onSelect: () => navigate('/envelopes/send') },
          ],
          trigger: (props) => h(Button, props, h(Plus, { 'aria-hidden': true }), 'New envelope', h(ChevronDown, { 'aria-hidden': true })),
        }),
      ] : null,
    }),
    me.signingEnabled === false ? h(Notice, { message: 'Signing isn\'t set up on this deployment yet, so envelopes can\'t be signed. An administrator of the deployment adds its settings.' }) : null,
    h(Notice, { message: opened ? '' : message.text, error: message.error }),
    h('div', { className: 'flex flex-col gap-3' },
      h('div', { className: 'flex flex-wrap items-center gap-2' },
        h(SearchBox, { id: 'envelope-search', label: 'Search envelopes', placeholder: 'Document, signer or email', value: filters.q, onSearch: (q) => set({ q }) }),
        h(FilterButton, { name: 'Date', value: filters.date, options: dateLabels, onChange: (date) => set({ date }) }),
        h(FilterButton, { name: 'Status', value: STATUSES[statusKey] ? statusKey : '', options: Object.fromEntries(Object.entries(STATUSES).map(([k, s]) => [k, s.label])), onChange: (key) => navigate(envelopesPath(key)) }),
        h(FilterButton, { name: 'Sender', value: filters.scope, options: SENDERS, onChange: (scope) => set({ scope: scope as Scope }) }),
        h(FilterButton, { name: 'Quick views', value: filters.view, options: VIEWS, onChange: (view) => set({ view }) }),
        h(TagsFilter, { picked: filters.tags, mine: myTags, what: 'envelopes', onChange: (tags) => set({ tags }) }),
        chips.length ? h(Button, { variant: 'ghost', onClick: clearAll }, 'Clear all') : null),
      h(FilterChips, { chips })),
    h(Card, { className: 'py-0' }, h(CardContent, { className: 'px-0' },
      envelopes === null ? h('p', { role: 'status', className: 'p-6 text-sm text-muted-foreground' }, 'Loading envelopes…')
        : envelopes.length === 0 ? h('div', { className: 'flex flex-col items-start gap-2 p-6' },
          h('p', { className: 'text-sm text-muted-foreground' }, chips.length ? 'No envelopes match.' : 'No envelopes yet.'),
          !chips.length ? h('p', { className: 'text-sm text-muted-foreground' }, manage ? 'Upload a template, then send an envelope from it. ' : 'Envelopes shared with you appear here. ', h(Link, { to: '/docs/getting-started', className: 'font-medium text-foreground underline underline-offset-4' }, 'How Esign works')) : null)
          : h(Table, { 'aria-label': 'Envelopes' },
            h(TableHeader, null, h(TableRow, null,
              h(TableHead, { className: 'pl-6' }, 'Name'), h(TableHead, null, 'Status'), h(TableHead, null, 'Owner'), h(TableHead, null, 'Last change'), h(TableHead, { className: 'pr-6' }, h('span', { className: 'sr-only' }, 'Actions')))),
            h(TableBody, null, ...envelopes.map((e) => h(TableRow, { key: e.id },
              h(TableCell, { className: 'pl-6 whitespace-normal' },
                h(Link, { to: `/envelopes/${e.id}`, className: 'font-medium underline-offset-4 hover:underline' }, name(e)),
                e.signers?.length ? h('div', { className: 'text-sm text-muted-foreground' }, `To: ${e.signers.map((s) => s.name).join(', ')}`) : null,
                h(TagList, { tags: e.tags })),
              h(TableCell, null, h(Progress, { envelope: e })),
              // A long owner name is cut short too, whole in its title, so the row's other columns stay in view.
              h(TableCell, { className: 'text-muted-foreground' }, h('span', { title: ownerName(e.owner, me), className: 'block max-w-48 truncate' }, ownerName(e.owner, me))),
              h(TableCell, { className: 'text-muted-foreground' }, dateTime(e.lastChangeAt ?? e.createdAt)),
              h(TableCell, { className: 'pr-6 text-right' }, h('div', { className: 'flex items-center justify-end gap-2' },
                primary(e),
                h(DropdownMenu, { label: `More for ${name(e)}`, items: menu(e), trigger: (props) => h(Button, { ...props, variant: 'ghost', size: 'icon-sm' }, h(Ellipsis, { 'aria-hidden': true })) }))))))))),
    h(Pager, { id: 'envelope', page: pager.page, pageSize, hasNext: pager.next !== undefined, busy: envelopes === null, onPageSize: setPageSize, onTurn: turn }),
    h(Dialog, { open: opened?.kind === 'void' && current?.status === 'DRAFT', onOpenChange: (o) => { if (!o) setOpened(null) }, label: 'Discard draft', dismissible: !busy },
      current && opened?.kind === 'void' && current.status === 'DRAFT' ? [
        h(DialogHeader, { key: 'header' }, h(DialogTitle, null, `Discard the draft ${name(current)}?`), h(DialogDescription, null, 'It was never sent: nobody was asked to sign it. This can\'t be undone.')),
        h(Notice, { key: 'notice', message: message.text, error: message.error }),
        h(DialogFooter, { key: 'footer' },
          h(Button, { variant: 'outline', disabled: busy, onClick: () => setOpened(null) }, 'Keep it'),
          h(Button, { variant: 'destructive', disabled: busy, onClick: () => voidEnvelope(current) }, busy ? 'Discarding…' : 'Discard draft')),
      ] : null),
    h(Dialog, { open: opened?.kind === 'void' && current?.status !== 'DRAFT', onOpenChange: (o) => { if (!o) setOpened(null) }, label: 'Void envelope', dismissible: !busy },
      current && opened?.kind === 'void' && current.status !== 'DRAFT' ? [
        h(DialogHeader, { key: 'header' }, h(DialogTitle, null, `Void ${name(current)}?`), h(DialogDescription, null, 'Signers who haven\'t signed can no longer open, verify or sign it. This can\'t be undone.')),
        h(Notice, { key: 'notice', message: message.text, error: message.error }),
        h('div', { key: 'reason', className: 'flex flex-col gap-2' },
          h(Label, { htmlFor: 'list-void-reason' }, 'Reason (optional, kept in the audit trail)'),
          h(Textarea, { id: 'list-void-reason', maxLength: 500, value: reason, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setReason(e.target.value) })),
        h(DialogFooter, { key: 'footer' },
          h(Button, { variant: 'outline', disabled: busy, onClick: () => setOpened(null) }, 'Keep it'),
          h(Button, { variant: 'destructive', disabled: busy, onClick: () => voidEnvelope(current) }, busy ? 'Voiding…' : 'Void envelope')),
      ] : null),
    h(SaveAsTemplateDialog, { open: opened?.kind === 'template', envelopeId: current?.id ?? '', documentName: current?.documentName, signers: current?.signers ?? [], onClose: () => setOpened(null) }),
    h(Dialog, { open: opened?.kind === 'tags', onOpenChange: (o) => { if (!o) setOpened(null) }, label: 'Your tags' },
      current && opened?.kind === 'tags' ? [
        h(DialogHeader, { key: 'header' }, h(DialogTitle, null, `Your tags on ${name(current)}`), h(DialogDescription, null, 'Only you see them. Tags, above the list, filters it by them.')),
        // A save that failed says so here: the page's notice is hidden while a dialog is open.
        h(Notice, { key: 'notice', message: message.error ? message.text : '', error: true }),
        h(TagsField, { key: 'tags', id: 'list-envelope-tags', value: current.tags ?? [], onChange: (tags) => saveTags(current, tags) }),
        h(DialogFooter, { key: 'footer' }, h(Button, { variant: 'outline', onClick: () => setOpened(null) }, 'Done')),
      ] : null),
    h(Dialog, { open: opened?.kind === 'share', onOpenChange: (o) => { if (!o) setOpened(null) }, label: 'Who sees the envelope', className: 'sm:max-w-2xl' },
      current && opened?.kind === 'share' ? [
        h(DialogHeader, { key: 'header' }, h(DialogTitle, null, `Who sees ${name(current)}`), h(DialogDescription, null, 'Its owner and the people it is shared with. Viewers see it; editors also void it and resend invitations; admins also share it.')),
        h(SharePanel, { key: current.id, kind: 'envelopes', id: current.id, me, onLeft: () => { setOpened(null); void load() } }),
        h(DialogFooter, { key: 'footer' }, h(Button, { variant: 'outline', onClick: () => setOpened(null) }, 'Close')),
      ] : null))
}

import { describe, expect, it } from 'vitest'
import { api } from '../../src/app/shared/index.ts'
import { runTick } from '../../src/app/server/lib/jobs/tick.ts'
import { adminNotices } from '../../src/app/server/lib/notifications/admins.ts'
import { COMPANY_SENDS_PER_DAY, MAX_ATTEMPTS, ORG_SENDS_PER_MINUTE, sweepOutbox } from '../../src/app/server/lib/notifications/outbox.ts'
import { prepareNotification } from '../../src/app/server/lib/notifications/queue.ts'
import type { MailEnv } from '../../src/app/server/lib/notifications/relay.ts'
import { appRequestWithDatabase, consoleHeaders } from '../support/server-harness.ts'
import { ADMIN_EMAIL, ADMIN_USER_ID, CONSOLE_ORGANIZATION_ID, count, getJson, ledgerHarness, OWNER_EMAIL, type LedgerHarness } from '../support/ledger-helpers.ts'

// The outbox (lib/notifications): a message is a row written in the batch of the change it tells someone about, sent
// through the platform's mail relay under a 60-second lease. The holder-mail hold keeps holder mail back until an app
// admin turns it off and releases or discards it; Cap Table counts its own sends and stays under the relay's limits; a
// 429 never uses up a try; other failures back off, then fail for good, for an app admin to send again.

const MINUTE = 60_000
const RELAY_URL = 'https://mail.example.test/v1/mail'

interface RelayCall { to: string; subject: string; text: string; html: string; replyTo?: string; organization: string | null; authorization: string | null }

/** A stand-in for the relay: records each message and answers as `answer` says (202 by default). */
function fakeRelay(answer: (call: RelayCall) => Response = () => new Response(null, { status: 202 })) {
  const calls: RelayCall[] = []
  const env: MailEnv = {
    SUGER_MAIL_URL: RELAY_URL,
    SUGER_APP_TOKEN: 'app-token-example',
    MAIL_FETCH: (async (_url: string, init: RequestInit) => {
      const headers = new Headers(init.headers)
      const call = { ...JSON.parse(String(init.body)) as RelayCall, organization: headers.get('x-suger-organization-id'), authorization: headers.get('authorization') }
      calls.push(call)
      return answer(call)
    }) as typeof fetch,
  }
  return { calls, env }
}

const tooMany = (seconds: number) => new Response(null, { status: 429, headers: { 'Retry-After': String(seconds) } })

function sweep(l: LedgerHarness, env: MailEnv) {
  return sweepOutbox({ db: l.db, env, now: () => l.clock.time }, () => true)
}

function tick(l: LedgerHarness, env: MailEnv) {
  return runTick({ db: l.db, env, config: l.config, now: () => l.clock.time, budget: { left: () => true } })
}

async function queue<T extends api.NotificationType>(l: LedgerHarness, type: T, params: Parameters<typeof prepareNotification<T>>[2]['params'], to: string, dedupe = `${type}:${to}:${Math.random()}`) {
  const { id, statement } = prepareNotification(l.db, l.clock.time, { orgId: l.orgId, type, toEmail: to, params, dedupeKey: dedupe })
  await l.db.batch([statement])
  return id
}

const exercise = (l: LedgerHarness, to = 'holder.one@example.test') =>
  queue(l, 'exercise.recorded', { organization: 'Acme Robotics', exerciseDate: '2026-10-20', resultingShareId: 'CS-12', iso: true }, to)
const emailChanged = (l: LedgerHarness, to = 'holder.one@example.test') =>
  queue(l, 'holder.email_changed', { organization: 'Acme Robotics', change: 'added', changedEmail: 'holder.new@example.test' }, to)

interface Row { status: string; attempts: number; next_attempt_at: number | null; last_error: string | null; params: string; held_reason: string | null }
const row = (l: LedgerHarness, id: string) =>
  l.db.prepare('SELECT status, attempts, next_attempt_at, last_error, params, held_reason FROM notifications WHERE id = ?').bind(id).first<Row>()

async function setHold(l: LedgerHarness, on: boolean) {
  const org = await getJson<api.Org>(l, l.sa, '')
  const response = await l.api('POST', l.path('/kill-switches'), l.sa, { version: org.version, holderMailHold: on })
  expect(response.status, await response.clone().text()).toBe(200)
}

const HOLD_OFF = { notifications: { hold: false } }

describe('queueing and the holder-mail hold', () => {
  it('holds holder mail while the hold is on, including for a company saved before the hold existed, and sends the rest', async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay()
    const held = await exercise(l)
    const changed = await emailChanged(l)
    expect((await row(l, held))).toMatchObject({ status: 'held', held_reason: 'hold', next_attempt_at: null })
    expect((await row(l, changed))?.status).toBe('queued')
    expect(await sweep(l, relay.env)).toMatchObject({ sent: 1, failed: 0 })
    expect(relay.calls).toHaveLength(1)
    const [call] = relay.calls
    expect(call).toMatchObject({ to: 'holder.one@example.test', organization: 'console-org-1', authorization: 'Bearer app-token-example', replyTo: 'equity@example.test' })
    expect(call!.text).not.toMatch(/\$|\d{3}-\d{2}-\d{4}/)
    expect((await row(l, held))?.status).toBe('held')
    expect((await row(l, changed))?.status).toBe('sent')
  })

  it('writes one message per change and recipient: a retried change queues nothing more', async () => {
    const l = await ledgerHarness()
    const params = { organization: 'Acme Robotics', change: 'added' as const, changedEmail: 'holder.new@example.test' }
    await queue(l, 'holder.email_changed', params, 'Holder.One@Example.test', 'email-change:1')
    await queue(l, 'holder.email_changed', params, 'holder.one@example.test', 'email-change:1')
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM notifications WHERE org_id = ?', l.orgId)).toBe(1)
    expect(await l.db.prepare('SELECT to_email FROM notifications').first('to_email')).toBe('holder.one@example.test')
  })

  it('turning the hold on holds the holder mail not yet sent, in the same change', async () => {
    const l = await ledgerHarness({ settings: HOLD_OFF })
    const queued = await exercise(l)
    const changed = await emailChanged(l)
    await setHold(l, true)
    expect(await row(l, queued)).toMatchObject({ status: 'held', held_reason: 'hold' })
    expect((await row(l, changed))?.status).toBe('queued')
    const audit = await l.db.prepare("SELECT details FROM audit_events WHERE org_id = ? AND action = 'system.kill_switch_changed' ORDER BY id DESC LIMIT 1").bind(l.orgId).first<string>('details')
    expect(JSON.parse(audit!)).toMatchObject({ summary: 'Holder mail held', holderMailHold: { from: false, to: true } })
  })

  it('releases held mail only once the hold is off, and only for an app admin', async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay()
    const one = await exercise(l, 'holder.one@example.test')
    l.clock.time += 1000
    const two = await exercise(l, 'holder.two@example.test')
    const list = await getJson<api.NotificationList>(l, l.sa, '/notifications?status=held')
    expect(list.items.map((item) => [item.id, item.label, item.status])).toEqual([[two, 'Exercise recorded', 'held'], [one, 'Exercise recorded', 'held']])
    await getJson(l, l.ro, '/notifications?status=held', 403)

    const refused = await l.api('POST', l.path('/notifications/release'), l.sa, { ids: [one] })
    expect(refused.status).toBe(422)
    expect(JSON.stringify(await refused.json())).toContain('HOLD_ON')

    await setHold(l, false)
    expect((await l.api('POST', l.path('/notifications/release'), l.ro, { ids: [one] })).status).toBe(403)
    const released = await l.api('POST', l.path('/notifications/release'), l.rw, { ids: [one] })
    expect(released.status).toBe(200)
    expect(((await released.json()) as api.NotificationItems).items.map((item) => item.status)).toEqual(['queued'])
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ? AND action = 'notifications.released'", l.orgId)).toBe(1)
    // Releasing it again finds nothing held.
    expect((await l.api('POST', l.path('/notifications/release'), l.rw, { ids: [one] })).status).toBe(409)

    await sweep(l, relay.env)
    expect(relay.calls.map((call) => call.to)).toEqual(['holder.one@example.test'])
    expect((await row(l, two))?.status).toBe('held')
  })

  it('discards held mail with a reason, and never sends it', async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay()
    const id = await exercise(l)
    expect((await l.api('POST', l.path('/notifications/discard'), l.sa, { ids: [id] })).status).toBe(400)
    const discarded = await l.api('POST', l.path('/notifications/discard'), l.sa, { ids: [id], reason: 'Written before the correction' })
    expect(discarded.status).toBe(200)
    expect((await row(l, id))?.status).toBe('cancelled')
    const audit = await l.db.prepare("SELECT details FROM audit_events WHERE org_id = ? AND action = 'notifications.discarded'").bind(l.orgId).first<string>('details')
    expect(JSON.parse(audit!)).toMatchObject({ count: 1, reason: 'Written before the correction' })
    await setHold(l, false)
    await sweep(l, relay.env)
    expect(relay.calls).toHaveLength(0)
  })

  it('keeps the mail routes closed while the company is frozen', async () => {
    const l = await ledgerHarness({ settings: { incident: { readOnly: true } } })
    const id = await exercise(l)
    expect((await l.api('POST', l.path('/notifications/discard'), l.sa, { ids: [id], reason: 'Not needed' })).status).toBe(403)
    expect((await row(l, id))?.status).toBe('held')
  })
})

describe('delivery', () => {
  it("waits while the company is frozen, and goes once the freeze is lifted", async () => {
    const l = await ledgerHarness({ settings: { incident: { readOnly: true } } })
    const relay = fakeRelay()
    const id = await emailChanged(l)
    await sweep(l, relay.env)
    expect(relay.calls).toHaveLength(0)
    const org = await getJson<api.Org>(l, l.sa, '')
    expect((await l.api('POST', l.path('/kill-switches'), l.sa, { version: org.version, incidentReadOnly: false })).status).toBe(200)
    await sweep(l, relay.env)
    expect((await row(l, id))?.status).toBe('sent')
  })

  it('holds back only the recipient the relay limits (429, an hour), without using up a try', async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay((call) => (call.to === 'busy@example.test' ? tooMany(3600) : new Response(null, { status: 202 })))
    const first = await emailChanged(l, 'busy@example.test')
    const second = await emailChanged(l, 'busy@example.test')
    const other = await emailChanged(l, 'other@example.test')
    await sweep(l, relay.env)
    expect(relay.calls.map((call) => call.to).sort()).toEqual(['busy@example.test', 'other@example.test'])
    for (const id of [first, second]) expect(await row(l, id)).toMatchObject({ status: 'queued', attempts: 0, next_attempt_at: l.clock.time + 3_600_000 })
    expect((await row(l, other))?.status).toBe('sent')
    // One try reached the relay for that recipient; the other message waited without one.
    const tries = await l.db.prepare('SELECT outcome FROM notification_attempts WHERE notification_id IN (?, ?)').bind(first, second).all()
    expect(tries.results).toEqual([{ outcome: 'deferred' }])
  })

  it("pauses the company's mail for a minute on a short 429, without using up a try", async () => {
    const l = await ledgerHarness()
    let answers = 0
    const relay = fakeRelay(() => (answers++ === 0 ? tooMany(60) : new Response(null, { status: 202 })))
    const ids = [await emailChanged(l, 'a@example.test'), await emailChanged(l, 'b@example.test')]
    await sweep(l, relay.env)
    expect(relay.calls).toHaveLength(1)
    expect(await row(l, ids[0]!)).toMatchObject({ status: 'queued', attempts: 0 })
    l.clock.time += 30_000
    await sweep(l, relay.env)
    expect(relay.calls).toHaveLength(1)
    l.clock.time += 31_000
    await sweep(l, relay.env)
    expect(relay.calls).toHaveLength(3)
    for (const id of ids) expect((await row(l, id))?.status).toBe('sent')
  })

  it('sends at most 10 a minute for an organization', async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay()
    for (let n = 0; n < ORG_SENDS_PER_MINUTE + 2; n += 1) await emailChanged(l, `holder${n}@example.test`)
    await sweep(l, relay.env)
    expect(relay.calls).toHaveLength(ORG_SENDS_PER_MINUTE)
    l.clock.time += MINUTE + 1
    await sweep(l, relay.env)
    expect(relay.calls).toHaveLength(ORG_SENDS_PER_MINUTE + 2)
  })

  it("stops below the company's daily count without calling the relay", async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay()
    const sent = await emailChanged(l, 'earlier@example.test')
    // A day's sends, spread over the last 23 hours so the per-minute count doesn't apply.
    await l.db.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?3)
       INSERT INTO notification_attempts (notification_id, org_id, attempt_no, lease_token, started_at, finished_at, outcome)
       SELECT ?1, ?2, i, 'earlier', ?4 - i * 150000, ?4 - i * 150000, 'sent' FROM n`,
    ).bind(sent, l.orgId, COMPANY_SENDS_PER_DAY, l.clock.time).run()
    const waiting = await emailChanged(l)
    await sweep(l, relay.env)
    expect(relay.calls.map((call) => call.to)).not.toContain('holder.one@example.test')
    expect((await row(l, waiting))?.status).toBe('queued')
    // A day later the oldest sends have aged out.
    l.clock.time += 86_400_000
    await sweep(l, relay.env)
    expect((await row(l, waiting))?.status).toBe('sent')
  })

  it('backs off 10, 20, 40 and 80 minutes after a failure, then fails for good for an app admin to send again', async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay(() => new Response(null, { status: 502 }))
    const id = await emailChanged(l)
    const waits: (number | null)[] = []
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      await sweep(l, relay.env)
      const after = await row(l, id)
      expect(after).toMatchObject({ status: 'failed', attempts: attempt, last_error: 'transient:http_502' })
      waits.push(after!.next_attempt_at === null ? null : (after!.next_attempt_at - l.clock.time) / MINUTE)
      if (after!.next_attempt_at !== null) l.clock.time = after!.next_attempt_at
    }
    expect(waits).toEqual([10, 20, 40, 80, null])
    expect(relay.calls).toHaveLength(MAX_ATTEMPTS)

    const failed = await getJson<api.NotificationList>(l, l.sa, '/notifications?status=failed')
    expect(failed.items.map((item) => [item.id, item.attempts, item.lastError])).toEqual([[id, MAX_ATTEMPTS, 'transient:http_502']])
    const resent = await l.api('POST', l.path(`/notifications/${id}/resend`), l.rw)
    expect(resent.status).toBe(200)
    const copy = await resent.json() as api.NotificationView
    expect(copy).toMatchObject({ status: 'queued', attempts: 0, type: 'holder.email_changed' })
    expect(copy.id).not.toBe(id)
    // Once only: the failed message keeps its single copy.
    expect((await l.api('POST', l.path(`/notifications/${id}/resend`), l.rw)).status).toBe(409)
    expect((await l.api('POST', l.path(`/notifications/${id}/resend`), l.ro)).status).toBe(403)
  })

  it('fails a refused message for good at once', async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay(() => new Response(null, { status: 400 }))
    const id = await emailChanged(l)
    await sweep(l, relay.env)
    expect(await row(l, id)).toMatchObject({ status: 'failed', attempts: 1, next_attempt_at: null, last_error: 'permanent:http_400' })
  })

  it('resends held holder mail held again while the hold is on', async () => {
    const l = await ledgerHarness({ settings: HOLD_OFF })
    const relay = fakeRelay(() => new Response(null, { status: 404 }))
    const id = await exercise(l)
    await sweep(l, relay.env)
    await setHold(l, true)
    const resent = await l.api('POST', l.path(`/notifications/${id}/resend`), l.sa)
    expect(resent.status).toBe(200)
    expect(((await resent.json()) as api.NotificationView).status).toBe('held')
  })

  it('tries a message again once its lease has run out, and records the lost try as unknown', async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay()
    const id = await emailChanged(l)
    // A worker claimed it and stopped before it finished.
    await l.db.batch([
      l.db.prepare("UPDATE notifications SET status = 'sending', lease_token = 'lost', lease_until = ?2, attempts = 1 WHERE id = ?1").bind(id, l.clock.time + MINUTE),
      l.db.prepare("INSERT INTO notification_attempts (notification_id, org_id, attempt_no, lease_token, started_at) VALUES (?1, ?2, 1, 'lost', ?3)").bind(id, l.orgId, l.clock.time),
    ])
    await sweep(l, relay.env)
    expect(relay.calls).toHaveLength(0)
    l.clock.time += MINUTE + 1
    await sweep(l, relay.env)
    expect(relay.calls).toHaveLength(1)
    expect(await row(l, id)).toMatchObject({ status: 'sent', attempts: 2 })
    const attempts = await l.db.prepare('SELECT attempt_no, outcome FROM notification_attempts WHERE notification_id = ? ORDER BY attempt_no').bind(id).all()
    expect(attempts.results).toEqual([{ attempt_no: 1, outcome: 'unknown' }, { attempt_no: 2, outcome: 'sent' }])
  })

  it("doesn't try again when the relay's answer is lost: it may have sent it", async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay(() => { throw new TypeError('network') })
    const id = await emailChanged(l)
    await sweep(l, relay.env)
    expect(await row(l, id)).toMatchObject({ status: 'failed', next_attempt_at: null, last_error: 'unknown:TypeError' })
  })

  it('sends nothing, and changes nothing, without the relay', async () => {
    const l = await ledgerHarness()
    const id = await emailChanged(l)
    await sweep(l, {})
    expect((await row(l, id))?.status).toBe('queued')
  })
})

describe('admin notices', () => {
  it('go to the app admins seen, and stop going to one who lost the role', async () => {
    const l = await ledgerHarness()
    const notice = async (dedupe: string) => {
      const { statements } = await adminNotices(l.db, l.clock.time, l.orgId, 'ops.system_alert', { organization: 'Acme Robotics', kind: 'ledger_verification_failed', date: '2026-10-21' }, dedupe)
      await l.db.batch(statements)
      return (await l.db.prepare("SELECT to_email FROM notifications WHERE dedupe_key LIKE ? ORDER BY to_email").bind(`${dedupe}:%`).all<{ to_email: string }>()).results.map((r) => r.to_email)
    }
    // The owner (an organization owner) and the admin are app admins; the reader records nothing.
    expect(await notice('first')).toEqual([ADMIN_EMAIL, OWNER_EMAIL])
    const demoted = consoleHeaders({ userId: ADMIN_USER_ID, role: 'EDITOR', email: ADMIN_EMAIL, name: 'Admin Example' })
    expect((await l.api('GET', '/api/me', demoted)).status).toBe(200)
    expect(await notice('second')).toEqual([OWNER_EMAIL])
  })

  it("alert the admins when the daily check fails, and send a digest of mail that failed for good", async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay((call) => (call.to === 'holder.one@example.test' ? new Response(null, { status: 400 }) : new Response(null, { status: 202 })))
    const id = await emailChanged(l)
    await sweep(l, relay.env)
    expect((await row(l, id))?.status).toBe('failed')
    await tick(l, relay.env)
    const digests = await l.db.prepare("SELECT to_email, params FROM notifications WHERE type = 'ops.delivery_failures' ORDER BY to_email").all<{ to_email: string; params: string }>()
    expect(digests.results.map((r) => r.to_email)).toEqual([ADMIN_EMAIL, OWNER_EMAIL])
    expect(JSON.parse(digests.results[0]!.params)).toMatchObject({ total: 1, failures: [{ notificationId: id, type: 'holder.email_changed', outcome: 'failed' }] })
    // Once a company-local day; the next tick sends them.
    await tick(l, relay.env)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM notifications WHERE type = 'ops.delivery_failures'")).toBe(2)
    expect(relay.calls.filter((call) => call.to === ADMIN_EMAIL)).toHaveLength(1)
  })

  it('Needs attention says when no app admin has been seen for 30 days, and while holder mail is held', async () => {
    const l = await ledgerHarness()
    await exercise(l)
    const kinds = async () => (await getJson<api.DashboardResponse>(l, l.ro, '/dashboard')).needsAttention.filter((item) => item.kind === 'HELD_EMAILS' || item.kind === 'NO_ADMIN_SEEN')
    expect(await kinds()).toEqual([{ kind: 'HELD_EMAILS', count: 1, dueDate: null, href: '/system' }])
    l.clock.time += 31 * 86_400_000
    expect((await kinds()).map((item) => item.kind)).toEqual(['HELD_EMAILS', 'NO_ADMIN_SEEN'])
    await getJson(l, l.sa, '/dashboard')
    expect((await kinds()).map((item) => item.kind)).toEqual(['HELD_EMAILS'])
  })
})

describe('housekeeping', () => {
  it("blanks a sent message's content a year on, and keeps the row", async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay()
    const id = await emailChanged(l)
    await sweep(l, relay.env)
    l.clock.time += 364 * 86_400_000
    await tick(l, {})
    expect((await row(l, id))?.params).not.toBe('{}')
    l.clock.time += 2 * 86_400_000
    await tick(l, {})
    expect(await row(l, id)).toMatchObject({ status: 'sent', params: '{}' })
  })

  it('leaves a company being imported as its archive has it, whatever the jobs do to other companies', async () => {
    const l = await ledgerHarness()
    const owner = consoleHeaders({ userId: 'console-user-2', organizationId: 'console-org-2', email: 'second.owner@example.test', name: 'Second Owner' })
    const created = await appRequestWithDatabase(l.db, '/api/orgs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgKey: 'second-example', legalName: 'Second Example, Inc.', displayName: 'Second Example', timezone: 'UTC' }),
    }, owner)
    expect(created.status, await created.clone().text()).toBe(201)
    const importing = (await created.json() as { id: string }).id
    const queueIn = async (orgId: string, to: string) => {
      const { id, statement } = prepareNotification(l.db, l.clock.time, {
        orgId, type: 'holder.email_changed', toEmail: to, dedupeKey: `${orgId}:${to}`,
        params: { organization: 'Second Example', change: 'added', changedEmail: 'holder.new@example.test' },
      })
      await l.db.batch([statement])
      return id
    }
    // The archive's rows: a message sent long ago, one whose lease lapsed on its last try, and one queued to a person
    // another company's mail is about to wait for.
    const old = await queueIn(importing, 'old.holder@example.test')
    await l.db.prepare("UPDATE notifications SET status = 'sending', attempts = 1, lease_token = 'lease-1', lease_until = ?1, updated_at = ?1 WHERE id = ?2").bind(l.clock.time, old).run()
    await l.db.prepare("UPDATE notifications SET status = 'sent', sent_at = ?1, lease_token = NULL, lease_until = NULL, updated_at = ?1 WHERE id = ?2").bind(l.clock.time, old).run()
    const lapsed = await queueIn(importing, 'lapsed.holder@example.test')
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      await l.db.prepare("UPDATE notifications SET status = 'sending', attempts = ?1, lease_token = ?2, lease_until = ?3, updated_at = ?3 WHERE id = ?4")
        .bind(attempt, `lease-${attempt}`, l.clock.time, lapsed).run()
    }
    const waiting = await queueIn(importing, 'busy@example.test')
    await l.db.prepare("UPDATE orgs SET status = 'importing', version = version + 1 WHERE id = ?").bind(importing).run()
    const before = await Promise.all([old, lapsed, waiting].map((id) => row(l, id)))

    l.clock.time += 366 * 86_400_000
    const relay = fakeRelay((call) => (call.to === 'busy@example.test' ? tooMany(3600) : new Response(null, { status: 202 })))
    await emailChanged(l, 'busy@example.test')
    await tick(l, relay.env)
    expect(relay.calls.map((call) => call.to)).toEqual(['busy@example.test'])
    expect(await Promise.all([old, lapsed, waiting].map((id) => row(l, id)))).toEqual(before)
  })

  it('leaves a restored company as its archive had it until the company is released', async () => {
    const l = await ledgerHarness()
    const relay = fakeRelay()
    const id = await emailChanged(l)
    await sweep(l, relay.env)
    const sha = 'a'.repeat(64)
    await l.db.prepare(
      `INSERT INTO archive_imports (id, console_organization_id, org_id, source_org_id, source, id_mode, manifest_sha256, expected, plan_sha256, step_count, created_by, created_at, updated_at)
       VALUES ('import_1', ?, ?, ?, 'export', 'keep', ?, '{}', ?, 0, ?, ?, ?)`,
    ).bind(CONSOLE_ORGANIZATION_ID, l.orgId, l.orgId, sha, sha, ADMIN_USER_ID, l.clock.time, l.clock.time).run()
    const move = (set: string) => l.db.prepare(`UPDATE archive_imports SET ${set}, version = version + 1 WHERE id = 'import_1'`).run()
    await move("status = 'finishing'")
    await move(`status = 'arrived', arrived_at = ${l.clock.time}`)
    l.clock.time += 366 * 86_400_000
    await tick(l, {})
    expect((await row(l, id))?.params).not.toBe('{}')
    await move(`status = 'released', released_at = ${l.clock.time}`)
    await tick(l, {})
    expect(await row(l, id)).toMatchObject({ status: 'sent', params: '{}' })
  })
})

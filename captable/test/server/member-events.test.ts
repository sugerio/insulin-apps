import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { api } from '../../src/app/shared/index.ts'
import type { MembersEnv } from '../../src/app/server/lib/access/members.ts'
import { runTick, type TickBudget } from '../../src/app/server/lib/jobs/tick.ts'
import { adminNotices } from '../../src/app/server/lib/notifications/admins.ts'
import { renderNotification } from '../../src/app/server/lib/notifications/templates.ts'
import { CONSOLE_ORGANIZATION_ID, consoleHeaders, type ConsoleIdentity } from '../support/server-harness.ts'
import {
  ADMIN, ADMIN_EMAIL, ADMIN_USER_ID, count, getJson, ledgerHarness, OWNER, OWNER_EMAIL, OWNER_USER_ID, READER_EMAIL, READER_USER_ID, type Identity,
  type LedgerHarness,
} from '../support/ledger-helpers.ts'

// Who has staff access, and whether the company approved it (lib/access/members.ts, lib/access/approved-staff.ts):
// requests and the platform's member events record each person seen with an app role that records changes or an
// organization role; the tick reads member events with one cursor for the app, and resyncs with member status in
// batches of 100 after a 410; the approved staff list flags anyone not on it under Needs attention, with one "access
// changed" notice to each app admin seen.

const EVENTS_URL = 'https://apps.example.test/__insulin/member-events'
const STATUS_URL = 'https://apps.example.test/__insulin/members/status'
const HOUR = 3_600_000

interface StatusMember { id: string; type: 'person' | null; status: 'member' | 'left' | 'gone'; appRole?: string; orgRole?: string }

/** A stand-in for the platform's member events and member status, for one organization. */
function fakePlatform() {
  const events: Record<string, unknown>[] = []
  const members = new Map<string, StatusMember>()
  const statusCalls: { org: string; ids: string[] }[] = []
  const eventCalls: (string | null)[] = []
  const state = { expired: false }
  const env: MembersEnv = {
    SUGER_MEMBER_EVENTS_URL: EVENTS_URL,
    SUGER_MEMBER_STATUS_URL: STATUS_URL,
    SUGER_APP_TOKEN: 'app-token-example',
    MEMBERS_FETCH: (async (input: string, init: RequestInit) => {
      const url = new URL(input)
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer app-token-example')
      if (url.href.startsWith(STATUS_URL)) {
        const body = JSON.parse(String(init.body)) as { org: string; ids: string[] }
        statusCalls.push(body)
        if (body.ids.length > 100) return Response.json({ error: 'invalid_request' }, { status: 400 })
        return Response.json({
          org: body.org, standing: 'active', owners: [],
          members: body.ids.map((id) => members.get(id) ?? { id, type: null, status: 'gone' }),
        })
      }
      const since = url.searchParams.get('since')
      eventCalls.push(since)
      const latest = events.length
      if (since === null) return Response.json({ events: [], cursor: String(latest), more: false })
      if (state.expired) return Response.json({ error: 'cursor_expired' }, { status: 410 })
      return Response.json({ events: events.slice(Number(since)), cursor: String(latest), more: false })
    }) as unknown as typeof fetch,
  }
  return {
    env, members, statusCalls, eventCalls, state,
    emit(event: Record<string, unknown>) {
      events.push({ id: String(events.length + 1), org: CONSOLE_ORGANIZATION_ID, at: '2026-10-20T20:00:00.000Z', ...event })
    },
    member(id: string, appRole: string, orgRole: string) {
      members.set(id, { id, type: 'person', status: 'member', appRole, orgRole })
    },
    /** The harness's three staff, still members as their requests showed them. */
    staffStay() {
      this.member(OWNER_USER_ID, 'ADMIN', 'OWNER')
      this.member(ADMIN_USER_ID, 'ADMIN', 'ADMIN')
      this.member(READER_USER_ID, 'EDITOR', 'APPS')
    },
  }
}

const always: TickBudget = { left: () => true }

function tick(l: LedgerHarness, env: MembersEnv, budget: TickBudget = always) {
  return runTick({ db: l.db, env, config: l.config, now: () => l.clock.time, budget })
}

/** A person in the organization, as the gateway sends them: an app role, and an organization role. */
function person(name: string, role: ConsoleIdentity['role'], orgRole: string): Identity {
  return { ...consoleHeaders({ userId: `user-${name}`, role, email: `${name}@example.test`, name: `${name} Example` }), 'x-suger-org-role': orgRole }
}

const OWNER_PERSON = { ...OWNER, 'x-suger-org-role': 'OWNER' }
const ADMIN_PERSON = { ...ADMIN, 'x-suger-org-role': 'ADMIN' }

async function seen(l: LedgerHarness, identity: Identity) {
  expect((await l.api('GET', '/api/me', identity)).status).toBe(200)
}

async function staff(l: LedgerHarness) {
  return getJson<api.ApprovedStaff>(l, l.sa, '/approved-staff')
}

async function saveList(l: LedgerHarness, entries: api.ApprovedStaffEntry[], identity: Identity = l.sa) {
  const { version } = await staff(l)
  const response = await l.api('POST', l.path('/approved-staff'), identity, { version, entries })
  expect(response.status, await response.clone().text()).toBe(200)
  return await response.json() as api.ApprovedStaff
}

const checks = (list: api.ApprovedStaff) => Object.fromEntries(list.people.map((row) => [row.email ?? row.userId, row.check]))

const accessNotices = (l: LedgerHarness) => l.db.prepare(
  "SELECT to_email, params FROM notifications WHERE org_id = ? AND type = 'ops.access_changed' ORDER BY to_email, params",
).bind(l.orgId).all<{ to_email: string; params: string }>().then(({ results }) => results.map((row) => ({ to: row.to_email, ...JSON.parse(row.params) as { person: string; appRole: string; orgRole: string | null; reason: string } })))

const needs = async (l: LedgerHarness) => (await getJson<api.DashboardResponse>(l, l.sa, '/dashboard')).needsAttention

const APPROVED: api.ApprovedStaffEntry[] = [
  { email: OWNER_EMAIL, appRole: 'ADMIN', orgRole: 'OWNER' },
  { email: ADMIN_EMAIL, appRole: 'ADMIN', orgRole: 'ADMIN' },
  // The harness's read-only staff member (Editor with view only) is staff too.
  { email: READER_EMAIL, appRole: 'EDITOR', orgRole: null },
]

beforeEach(() => {
  process.env.SUGER_TRUST_ORG_ROLE = 'true'
})
afterEach(() => {
  delete process.env.SUGER_TRUST_ORG_ROLE
})

describe('the approved staff list', () => {
  it('is off until an app admin first saves it, and then flags anyone not on it, with one notice per person to each admin seen', async () => {
    const l = await ledgerHarness()
    await seen(l, OWNER_PERSON)
    await seen(l, ADMIN_PERSON)
    const third = person('third', 'EDITOR', 'APPS')
    const fourth = person('fourth', 'VIEWER', 'VIEWER')
    await seen(l, third)
    await seen(l, fourth)
    // Off: nobody is checked, and nobody is told.
    expect(await staff(l)).toMatchObject({ enabled: false, version: 0, entries: [] })
    expect(Object.values(checks(await staff(l)))).toEqual(['not_checked', 'not_checked', 'not_checked', 'not_checked', 'not_checked'])
    expect((await needs(l)).map((item) => item.kind)).not.toContain('UNAPPROVED_ACCESS')

    const saved = await saveList(l, APPROVED)
    expect(saved).toMatchObject({ enabled: true, version: 1 })
    expect(checks(saved)).toMatchObject({
      [OWNER_EMAIL]: 'approved', [ADMIN_EMAIL]: 'approved', [READER_EMAIL]: 'approved',
      'third@example.test': 'not_listed', 'fourth@example.test': 'not_listed',
    })
    // The owner's next request binds their platform id to their entry.
    const read = await staff(l)
    expect(read.entries.map((entry) => [entry.email, entry.bound])).toEqual([[ADMIN_EMAIL, false], [OWNER_EMAIL, true], [READER_EMAIL, false]])
    expect(read.people).toEqual(saved.people)
    expect((await needs(l)).find((item) => item.kind === 'UNAPPROVED_ACCESS')).toEqual({ kind: 'UNAPPROVED_ACCESS', count: 2, dueDate: null, href: api.SYSTEM_HREF })
    // The save itself tells nobody; the next time each is seen, every admin seen hears of them, once.
    expect(await accessNotices(l)).toEqual([])
    l.clock.time += 2 * HOUR
    for (const identity of [third, fourth, third, fourth, OWNER_PERSON, ADMIN_PERSON]) await seen(l, identity)
    l.clock.time += 2 * HOUR
    for (const identity of [third, fourth]) await seen(l, identity)
    const notices = await accessNotices(l)
    expect(notices.map((notice) => [notice.to, notice.person])).toEqual([
      [ADMIN_EMAIL, 'fourth@example.test'], [ADMIN_EMAIL, 'third@example.test'],
      [OWNER_EMAIL, 'fourth@example.test'], [OWNER_EMAIL, 'third@example.test'],
    ])
    expect(notices.find((notice) => notice.person === 'fourth@example.test')).toMatchObject({ appRole: 'VIEWER', orgRole: 'VIEWER', reason: 'not_listed' })
    expect(notices.find((notice) => notice.person === 'third@example.test')).toMatchObject({ appRole: 'EDITOR', orgRole: null, reason: 'not_listed' })
    const context = { link: (path: string) => `https://captable.example.test${path}`, contact: null }
    const toOwner = (who: string) => JSON.stringify(Object.fromEntries(Object.entries(notices.find((notice) => notice.to === OWNER_EMAIL && notice.person === who)!).filter(([key]) => key !== 'to')))
    const fourthMail = renderNotification('ops.access_changed', toOwner('fourth@example.test'), context)
    expect(fourthMail.subject).toBe('Acme Robotics: someone not on the approved staff list has access')
    expect(fourthMail.text).toContain("fourth@example.test has Viewer access to Cap Table and the organization role Viewer in Acme Robotics, and isn't on the company's approved staff list.")
    expect(fourthMail.text).toContain("An organization role shows the organization's people page, which lists the company's holders.")
    expect(fourthMail.text).toContain('Open Company › System: https://captable.example.test/system')
    const thirdMail = renderNotification('ops.access_changed', toOwner('third@example.test'), context)
    expect(thirdMail.text).toContain('third@example.test has Editor access to Cap Table in Acme Robotics')
    expect(thirdMail.text).not.toContain('people page')
    // The audit names counts, never addresses.
    const audit = await l.db.prepare("SELECT details FROM audit_events WHERE org_id = ? AND action = 'approved_staff.saved'").bind(l.orgId).first<string>('details')
    expect(JSON.parse(audit!)).toEqual({ summary: 'Approved staff list saved, and the check turned on: 3 listed', entries: 3, added: 3, removed: 0, changed: 0, checkTurnedOn: true })
    expect(audit).not.toContain('@')
  })

  it('flags someone above their entry, and a later rise in their access sends a new notice', async () => {
    const l = await ledgerHarness()
    await seen(l, OWNER_PERSON)
    await saveList(l, [...APPROVED, { email: 'riley@example.test', appRole: 'VIEWER', orgRole: 'VIEWER' }])
    const riley = person('riley', 'VIEWER', 'VIEWER')
    await seen(l, riley)
    expect(checks(await staff(l))['riley@example.test']).toBe('approved')
    l.clock.time += 1000
    await seen(l, person('riley', 'EDITOR', 'EDITOR'))
    expect(checks(await staff(l))['riley@example.test']).toBe('above_level')
    expect((await accessNotices(l)).map((notice) => [notice.to, notice.person, notice.appRole, notice.orgRole, notice.reason])).toEqual([
      [ADMIN_EMAIL, 'riley@example.test', 'EDITOR', 'EDITOR', 'above_level'],
      [OWNER_EMAIL, 'riley@example.test', 'EDITOR', 'EDITOR', 'above_level'],
    ])
    // Back down, then up again: a new change of access, and a new notice to each admin.
    l.clock.time += 1000
    await seen(l, riley)
    l.clock.time += 1000
    await seen(l, person('riley', 'EDITOR', 'EDITOR'))
    expect(await accessNotices(l)).toHaveLength(4)
  })

  it('can be edited under the incident freeze, in a browser, by an app admin, against the version read', async () => {
    const l = await ledgerHarness()
    await saveList(l, APPROVED)
    const org = await getJson<api.Org>(l, l.sa, '')
    expect((await l.api('POST', l.path('/kill-switches'), l.sa, { version: org.version, incidentReadOnly: true })).status).toBe(200)
    const changed = await saveList(l, [...APPROVED, { email: 'Sam@Example.test', appRole: 'EDITOR', orgRole: null }])
    expect(changed.entries.map((entry) => entry.email)).toContain('sam@example.test')
    expect(changed.version).toBe(2)
    // A stale version: nothing is written.
    const stale = await l.api('POST', l.path('/approved-staff'), l.sa, { version: 1, entries: [] })
    expect(stale.status).toBe(409)
    expect((await staff(l)).entries).toHaveLength(4)
    // An AI agent or an API client can't change it, and an Editor can't read it.
    const viaMcp = await l.api('POST', l.path('/approved-staff'), { ...l.sa, 'x-suger-access-via': 'mcp' }, { version: 2, entries: [] })
    expect(viaMcp.status).toBe(403)
    expect((await l.api('GET', l.path('/approved-staff'), l.ro)).status).toBe(403)
    const twice = await l.api('POST', l.path('/approved-staff'), l.sa, {
      version: 2, entries: [{ email: 'sam@example.test', appRole: 'EDITOR', orgRole: null }, { email: 'SAM@example.test', appRole: 'VIEWER', orgRole: null }],
    })
    expect(twice.status).toBe(400)
  })

  it('binds a person seen first through a member event once they visit: an approved one raises no alarm', async () => {
    const l = await ledgerHarness()
    const platform = fakePlatform()
    platform.staffStay()
    await tick(l, platform.env)
    await saveList(l, [...APPROVED, { email: 'jordan@example.test', appRole: 'EDITOR', orgRole: null }])
    platform.emit({ type: 'returned', user: 'user-jordan', appRole: 'EDITOR', orgRole: 'APPS' })
    platform.emit({ type: 'returned', user: 'user-quinn', appRole: 'EDITOR', orgRole: 'APPS' })
    await tick(l, platform.env)
    let list = await staff(l)
    expect(checks(list)).toMatchObject({ 'user-jordan': 'not_identified', 'user-quinn': 'not_identified' })
    expect((await needs(l)).map((item) => item.kind)).not.toContain('UNAPPROVED_ACCESS')
    await seen(l, person('jordan', 'EDITOR', 'APPS'))
    await seen(l, person('quinn', 'EDITOR', 'APPS'))
    list = await staff(l)
    expect(checks(list)).toMatchObject({ 'jordan@example.test': 'approved', 'quinn@example.test': 'not_listed' })
    expect(list.entries.find((entry) => entry.email === 'jordan@example.test')?.bound).toBe(true)
    expect((await accessNotices(l)).map((notice) => [notice.to, notice.person])).toEqual([[ADMIN_EMAIL, 'quinn@example.test'], [OWNER_EMAIL, 'quinn@example.test']])
    // A bound entry matches its person only: someone else later signing in with that address isn't approved by it.
    await seen(l, { ...person('jordan', 'EDITOR', 'APPS'), 'x-suger-user-id': 'user-not-jordan' })
    expect((await staff(l)).people.filter((row) => row.email === 'jordan@example.test').map((row) => row.check).sort()).toEqual(['approved', 'not_listed'])
  })
})

describe('member events on the tick', () => {
  it('stops admin notices to someone who lost Admin, and keeps a frozen company current, with an audit row per event', async () => {
    const l = await ledgerHarness()
    const platform = fakePlatform()
    await seen(l, OWNER_PERSON)
    await seen(l, ADMIN_PERSON)
    const recipients = async () => (await adminNotices(l.db, l.clock.time, l.orgId, 'ops.system_alert', {
      organization: 'Acme Robotics', kind: 'ledger_verification_failed', date: '2026-10-20',
    }, `system-alert:${l.clock.time}`)).statements.length
    expect(await recipients()).toBe(2)
    // The first run takes the cursor (a resync of everyone held: all still members).
    platform.staffStay()
    expect((await tick(l, platform.env)).jobs['member-events']).toEqual({ status: 'ok' })
    expect(platform.eventCalls).toEqual([null])
    const before = await l.db.prepare('SELECT MAX(org_seq) AS seq FROM audit_events WHERE org_id = ?').bind(l.orgId).first<number>('seq')
    const org = await getJson<api.Org>(l, l.sa, '')
    expect((await l.api('POST', l.path('/kill-switches'), l.sa, { version: org.version, incidentReadOnly: true })).status).toBe(200)
    platform.emit({ type: 'role_changed', user: ADMIN_USER_ID, appRole: 'EDITOR', orgRole: 'EDITOR' })
    platform.emit({ type: 'client_revoked', client: 'client-example' })
    platform.emit({ type: 'returned', user: 'user-holder', appRole: 'VIEWER', orgRole: 'APPS' })
    await tick(l, platform.env)
    expect(platform.eventCalls).toEqual([null, '0'])
    expect(await recipients()).toBe(1)
    const row = await l.db.prepare('SELECT app_role, org_role, left_at FROM seen_members WHERE org_id = ? AND user_id = ?').bind(l.orgId, ADMIN_USER_ID).first()
    expect(row).toEqual({ app_role: 'EDITOR', org_role: 'EDITOR', left_at: null })
    const audit = await l.db.prepare(
      "SELECT action, target_type, target_id, actor_kind, details FROM audit_events WHERE org_id = ? AND org_seq > ? AND action LIKE 'member.%' ORDER BY org_seq",
    ).bind(l.orgId, before).all<{ action: string; target_type: string; target_id: string; actor_kind: string; details: string }>()
    expect(audit.results.map((entry) => [entry.action, entry.target_type, entry.target_id, entry.actor_kind])).toEqual([
      ['member.role_changed', 'member', ADMIN_USER_ID, 'system'],
      ['member.client_revoked', 'api_client', 'client-example', 'system'],
      ['member.returned', 'member', 'user-holder', 'system'],
    ])
    // A holder's access isn't staff access: nothing is kept about them but the audit row.
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM seen_members WHERE user_id = 'user-holder'")).toBe(0)
    // Leaving: the next tick goes on from the cursor, and nothing is applied twice.
    platform.emit({ type: 'left', user: OWNER_USER_ID })
    await tick(l, platform.env)
    await tick(l, platform.env)
    expect(await recipients()).toBe(0)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE org_seq > ? AND action LIKE 'member.%'", before)).toBe(4)
  })

  it('skips a company being imported', async () => {
    const l = await ledgerHarness()
    const platform = fakePlatform()
    const importing = '00000000-0000-4000-8000-000000000201'
    await l.db.prepare(
      `INSERT INTO orgs (id, console_organization_id, org_key, slug, status, legal_name, display_name, timezone, settings, created_at, updated_at)
       VALUES (?, ?, 'importing-org', 'importing-org', 'importing', 'Importing Example, Inc.', 'Importing Example', 'UTC', '{}', ?, ?)`,
    ).bind(importing, CONSOLE_ORGANIZATION_ID, l.clock.time, l.clock.time).run()
    await tick(l, platform.env)
    platform.emit({ type: 'returned', user: 'user-sky', appRole: 'ADMIN', orgRole: 'ADMIN' })
    await tick(l, platform.env)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM seen_members WHERE user_id = 'user-sky' AND org_id = ?", l.orgId)).toBe(1)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM seen_members WHERE org_id = ?', importing)).toBe(0)
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM audit_events WHERE org_id = ?', importing)).toBe(0)
  })

  it('restarts the cursor after a 410, and resyncs everyone held with member status, at most 100 at a time, saving its progress', async () => {
    const l = await ledgerHarness()
    const platform = fakePlatform()
    // The first run: a fresh cursor, and a resync of the harness's three staff.
    for (const id of [OWNER_USER_ID, ADMIN_USER_ID]) platform.member(id, 'ADMIN', 'ADMIN')
    await tick(l, platform.env)
    expect(platform.statusCalls).toHaveLength(1)
    // The reader wasn't a member any more: the resync found it.
    expect(await count(l.db, 'SELECT COUNT(*) AS n FROM seen_members WHERE left_at IS NOT NULL')).toBe(1)
    // 250 more people held, 50 of whom left while the cursor was too old.
    const statements = []
    for (let n = 0; n < 250; n += 1) {
      const id = `user-${String(n).padStart(3, '0')}`
      statements.push(l.db.prepare(
        `INSERT INTO seen_members (org_id, user_id, email, display_name, app_role, org_role, first_seen_at, last_seen_at, access_changed_at, left_at)
         VALUES (?, ?, ?, NULL, 'EDITOR', 'APPS', ?, ?, ?, NULL)`,
      ).bind(l.orgId, id, `${id}@example.test`, l.clock.time, l.clock.time, l.clock.time))
      if (n % 5 !== 0) platform.member(id, 'EDITOR', 'APPS')
    }
    await l.db.batch(statements)
    platform.statusCalls.length = 0
    platform.state.expired = true
    // A tick with time for one batch only: the rest waits, with the progress saved.
    const short: TickBudget = { left: () => platform.statusCalls.length < 1 }
    expect((await tick(l, platform.env, short)).jobs['member-events']).toEqual({ status: 'cut_off' })
    expect(platform.statusCalls.map((call) => call.ids.length)).toEqual([100])
    platform.state.expired = false
    await tick(l, platform.env)
    const batches = platform.statusCalls.map((call) => call.ids.length)
    expect(Math.max(...batches)).toBeLessThanOrEqual(100)
    expect(platform.statusCalls.every((call) => call.org === CONSOLE_ORGANIZATION_ID)).toBe(true)
    const checked = platform.statusCalls.flatMap((call) => call.ids)
    // All 253 people held, each checked once.
    expect(checked).toHaveLength(253)
    expect(new Set(checked).size).toBe(253)
    expect(batches).toEqual([100, 100, 53])
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM seen_members WHERE user_id LIKE 'user-%' AND left_at IS NOT NULL")).toBe(50)
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM audit_events WHERE action = 'member.left'")).toBe(51)
    // The cursor the resync took is where events go on from.
    const cursor = JSON.parse((await l.db.prepare("SELECT cursor FROM job_cursors WHERE job = 'member-events' AND org_id = ''").first<string>('cursor'))!)
    expect(cursor).toEqual({ since: '0', resync: null })
    platform.emit({ type: 'left', user: 'user-001' })
    await tick(l, platform.env)
    expect(platform.eventCalls.at(-1)).toBe('0')
    expect(await count(l.db, "SELECT COUNT(*) AS n FROM seen_members WHERE user_id = 'user-001' AND left_at IS NOT NULL")).toBe(1)
  })
})

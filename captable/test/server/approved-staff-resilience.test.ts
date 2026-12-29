import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { api } from '../../src/app/shared/index.ts'
import type { MembersEnv } from '../../src/app/server/lib/access/members.ts'
import { runTick } from '../../src/app/server/lib/jobs/tick.ts'
import { consoleHeaders, type ConsoleIdentity } from '../support/server-harness.ts'
import { ADMIN_EMAIL, getJson, ledgerHarness, OWNER_EMAIL, READER_EMAIL, sendApi, type Identity, type LedgerHarness } from '../support/ledger-helpers.ts'
import { memberPlatform } from '../support/member-platform.ts'

// A failed approved-staff check (lib/access/approved-staff.ts `checkSeenPerson`) never fails a person's request and never
// stops the tick's other people (lib/access/members.ts): what was recorded stays recorded, the failure is logged by its
// class alone, and the next change of the person's row checks again under the same dedupe key.

const checker = vi.hoisted(() => ({ failing: new Set<string>(), calls: [] as string[] }))

vi.mock('../../src/app/server/lib/access/approved-staff.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/app/server/lib/access/approved-staff.ts')>()
  return {
    ...original,
    checkSeenPerson: async (...args: Parameters<typeof original.checkSeenPerson>) => {
      checker.calls.push(args[3])
      // As a refused parameter would, and worse: the error's message and even its name hold the address.
      if (checker.failing.has(args[3])) throw Object.assign(new TypeError('ida@bücher.test is not an e-mail address'), { name: 'ida@bücher.test' })
      return original.checkSeenPerson(...args)
    },
  }
})

const HOUR = 3_600_000
const IDA_EMAIL = 'ida@bücher.test'
const QUINN = '30000000-0000-4000-8000-000000000001'
const SKY = '30000000-0000-4000-8000-000000000002'

const APPROVED: api.ApprovedStaffEntry[] = [
  { email: OWNER_EMAIL, appRole: 'ADMIN', orgRole: 'OWNER' },
  { email: ADMIN_EMAIL, appRole: 'ADMIN', orgRole: 'ADMIN' },
  { email: READER_EMAIL, appRole: 'EDITOR', orgRole: null },
]

function staffMember(userId: string, email: string, role: ConsoleIdentity['role'] = 'EDITOR', orgRole = 'APPS'): Identity {
  return { ...consoleHeaders({ userId, role, email: encodeURIComponent(email), name: 'Example Person' }), 'x-suger-org-role': orgRole }
}

async function saveList(l: LedgerHarness, entries: api.ApprovedStaffEntry[]) {
  const { version } = await getJson<api.ApprovedStaff>(l, l.sa, '/approved-staff')
  const response = await l.api('POST', l.path('/approved-staff'), l.sa, { version, entries })
  expect(response.status, await response.clone().text()).toBe(200)
}

const accessNotices = (l: LedgerHarness) => l.db.prepare(
  "SELECT to_email, params FROM notifications WHERE org_id = ? AND type = 'ops.access_changed' ORDER BY to_email, params",
).bind(l.orgId).all<{ to_email: string; params: string }>().then(({ results }) => results.map((row) => [row.to_email, (JSON.parse(row.params) as { person: string }).person]))

const seenRow = (l: LedgerHarness, userId: string) => l.db.prepare(
  'SELECT email, app_role, last_seen_at, access_changed_at FROM seen_members WHERE org_id = ? AND user_id = ?',
).bind(l.orgId, userId).first<{ email: string; app_role: string; last_seen_at: number; access_changed_at: number }>()

function tick(l: LedgerHarness, env: MembersEnv) {
  return runTick({ db: l.db, env, config: l.config, now: () => l.clock.time, budget: { left: () => true } })
}

/** The lines logged for a failed check. */
const failures = (logged: { mock: { calls: unknown[][] } }) => logged.mock.calls
  .map((call) => String(call[0])).filter((line) => line.includes('approved_staff_check_failed'))

beforeEach(() => {
  process.env.SUGER_TRUST_ORG_ROLE = 'true'
})
afterEach(() => {
  delete process.env.SUGER_TRUST_ORG_ROLE
  checker.failing.clear()
  checker.calls.length = 0
  vi.restoreAllMocks()
})

describe('a failed approved-staff check', () => {
  it("never fails the person's request: their row is written, the failure logged without the address, and the next change checks again", async () => {
    const l = await ledgerHarness()
    await saveList(l, APPROVED)
    checker.failing.add('user-ida')
    checker.calls.length = 0
    const logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    const firstSeen = l.clock.time
    const response = await l.api('GET', '/api/me', staffMember('user-ida', IDA_EMAIL))
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await seenRow(l, 'user-ida')).toEqual({ email: IDA_EMAIL, app_role: 'EDITOR', last_seen_at: firstSeen, access_changed_at: firstSeen })
    expect(checker.calls).toEqual(['user-ida'])
    const lines = failures(logged)
    // The class, as a fixed label: not the message, nor the name the error carries.
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([{ event: 'approved_staff_check_failed', orgId: l.orgId, errorClass: 'TypeError' }])
    expect(lines.join('\n')).not.toContain('@')
    expect(lines.join('\n')).not.toContain('user-ida')
    expect(await accessNotices(l)).toEqual([])
    // Within the hour her row doesn't change, so nothing runs; the hourly refresh changes it and checks again, under the
    // key of the same change of access.
    checker.failing.clear()
    l.clock.time += 1000
    expect((await l.api('GET', '/api/me', staffMember('user-ida', IDA_EMAIL))).status).toBe(200)
    expect(checker.calls).toEqual(['user-ida'])
    for (const hours of [2, 4]) {
      l.clock.time = firstSeen + hours * HOUR
      expect((await l.api('GET', '/api/me', staffMember('user-ida', IDA_EMAIL))).status).toBe(200)
      expect(await seenRow(l, 'user-ida')).toMatchObject({ last_seen_at: l.clock.time, access_changed_at: firstSeen })
    }
    expect(checker.calls).toEqual(['user-ida', 'user-ida', 'user-ida'])
    expect(await accessNotices(l)).toEqual([[ADMIN_EMAIL, IDA_EMAIL], [OWNER_EMAIL, IDA_EMAIL]])
    const keys = await l.db.prepare("SELECT dedupe_key FROM notifications WHERE org_id = ? AND type = 'ops.access_changed' ORDER BY dedupe_key").bind(l.orgId).all<{ dedupe_key: string }>()
    expect(keys.results.map((row) => row.dedupe_key)).toEqual([`access-changed:user-ida:${firstSeen}:${ADMIN_EMAIL}`, `access-changed:user-ida:${firstSeen}:${OWNER_EMAIL}`])
  })

  it('is the only failure caught: a recording batch that fails still fails the request, and nothing is checked', async () => {
    const l = await ledgerHarness()
    await saveList(l, APPROVED)
    // The batch itself fails, as a write D1 refuses would.
    await l.db.prepare(
      "CREATE TRIGGER test_seen_fails BEFORE INSERT ON seen_members WHEN NEW.user_id = 'user-ida' BEGIN SELECT RAISE(ABORT, 'recording failed'); END",
    ).run()
    checker.calls.length = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    const response = await sendApi('GET', '/api/me', staffMember('user-ida', IDA_EMAIL), undefined, {}, { allowInternal: true })
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ error: { code: 'internal' } })
    expect(await seenRow(l, 'user-ida')).toBeNull()
    expect(checker.calls).toEqual([])
    expect(failures(logged)).toEqual([])
  })

  it("on the tick, doesn't stop the next person's check, from member events or a resync", async () => {
    const l = await ledgerHarness()
    const platform = memberPlatform()
    platform.staffStay()
    await tick(l, platform.env)
    // Two people approved as Editors and seen as such; then each is given an organization role their entry doesn't allow.
    await saveList(l, [...APPROVED, { email: 'quinn@example.test', appRole: 'EDITOR', orgRole: null }, { email: 'sky@example.test', appRole: 'EDITOR', orgRole: null }])
    for (const [id, email] of [[QUINN, 'quinn@example.test'], [SKY, 'sky@example.test']] as const) {
      platform.member(id, 'EDITOR', 'APPS')
      expect((await l.api('GET', '/api/me', staffMember(id, email))).status).toBe(200)
    }
    expect(await accessNotices(l)).toEqual([])
    checker.failing.add(QUINN)
    checker.calls.length = 0
    const logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    platform.emit({ type: 'role_changed', user: QUINN, appRole: 'EDITOR', orgRole: 'EDITOR' })
    platform.emit({ type: 'role_changed', user: SKY, appRole: 'EDITOR', orgRole: 'EDITOR' })
    expect((await tick(l, platform.env)).jobs['member-events']).toEqual({ status: 'ok' })
    expect(checker.calls).toEqual([QUINN, SKY])
    expect(await accessNotices(l)).toEqual([[ADMIN_EMAIL, 'sky@example.test'], [OWNER_EMAIL, 'sky@example.test']])
    expect(failures(logged).map((line) => JSON.parse(line) as unknown)).toEqual([{ event: 'approved_staff_check_failed', orgId: l.orgId, errorClass: 'TypeError' }])
    const cursor = JSON.parse((await l.db.prepare("SELECT cursor FROM job_cursors WHERE job = 'member-events' AND org_id = ''").first<string>('cursor'))!)
    expect(cursor).toEqual({ since: '2', resync: null })

    // A resync after a 410 finds both raised again, as member status says: the same, under the new change of access.
    l.clock.time += 1000
    platform.member(QUINN, 'EDITOR', 'VIEWER')
    platform.member(SKY, 'EDITOR', 'VIEWER')
    platform.state.expired = true
    checker.calls.length = 0
    expect((await tick(l, platform.env)).jobs['member-events']).toEqual({ status: 'ok' })
    expect(checker.calls).toEqual([QUINN, SKY])
    expect((await seenRow(l, SKY))?.access_changed_at).toBe(l.clock.time)
    expect((await accessNotices(l)).filter(([, person]) => person === 'sky@example.test')).toHaveLength(4)
    expect((await accessNotices(l)).filter(([, person]) => person === 'quinn@example.test')).toHaveLength(0)
    expect(failures(logged)).toHaveLength(2)
    expect(failures(logged).join('\n')).not.toContain('@')
  })
})

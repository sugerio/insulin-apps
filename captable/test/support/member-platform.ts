import { expect } from 'vitest'
import type { MembersEnv } from '../../src/app/server/lib/access/members.ts'
import { ADMIN_USER_ID, OWNER_USER_ID, READER_USER_ID } from './ledger-helpers.ts'
import { CONSOLE_ORGANIZATION_ID } from './server-harness.ts'

// The platform's member endpoints for tests of lib/access/members.ts: events after a cursor (410 once expired), and
// member status for up to 100 ids.

const EVENTS_URL = 'https://apps.example.test/__insulin/member-events'
const STATUS_URL = 'https://apps.example.test/__insulin/members/status'
const PLATFORM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

interface StatusMember {
  id: string; type: 'person' | null; status: 'member' | 'left' | 'gone'; appRole?: string; orgRole?: string; standing?: string; permissions?: string[]
}

/** A stand-in for the platform's member events and member status, for one organization. */
export function memberPlatform() {
  const events: Record<string, unknown>[] = []
  const members = new Map<string, StatusMember>()
  const statusCalls: { org: string; ids: string[] }[] = []
  const eventCalls: (string | null)[] = []
  const state = { expired: false, orgStanding: 'active' }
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
        // As the gateway (members/endpoints.ts): more than 100 ids, or one that isn't a platform id (a v4 UUID), refuses
        // the whole batch.
        if (body.ids.length > 100 || !body.ids.every((id) => PLATFORM_ID.test(id))) return Response.json({ error: 'invalid_request' }, { status: 400 })
        return Response.json({
          org: body.org, standing: state.orgStanding, owners: [],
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
    /** A member with an active account, unless `extra` says otherwise; `permissions` as for an app with a catalog. */
    member(id: string, appRole: string, orgRole: string, extra: Pick<StatusMember, 'standing' | 'permissions'> = {}) {
      members.set(id, { id, type: 'person', status: 'member', appRole, orgRole, standing: 'active', ...extra })
    },
    /** The harness's three staff, still members as their requests showed them. */
    staffStay() {
      this.member(OWNER_USER_ID, 'ADMIN', 'OWNER')
      this.member(ADMIN_USER_ID, 'ADMIN', 'ADMIN')
      this.member(READER_USER_ID, 'EDITOR', 'APPS')
    },
  }
}

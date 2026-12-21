import { api } from '#shared'
import { Hono, type Context } from 'hono'
import { insertAudit } from '../lib/audit.ts'
import { ApiError, clientIp, notFound, readJson, userAgent } from '../lib/http.ts'
import { commitIdempotent, prepareIdempotency } from '../lib/idempotency.ts'
import { deliverSoon } from '../lib/notifications/outbox.ts'
import { prepareNotification } from '../lib/notifications/queue.ts'
import { checkParams } from '../lib/notifications/templates.ts'
import { orgSettings } from '../lib/read/org.ts'
import type { AppDeps, AppEnv } from '../types.ts'

// Company › System's mail, for an app admin: the messages the holder-mail hold keeps back (release or discard them)
// and the ones that failed for good (resend them).

interface NotificationRow {
  id: string
  org_id: string
  type: string
  to_email: string
  to_name: string | null
  params: string
  status: api.NotificationStatus
  attempts: number
  related_type: string | null
  related_id: string | null
  created_at: number
  sent_at: number | null
  next_attempt_at: number | null
  last_error: string | null
}

const COLUMNS = 'id, org_id, type, to_email, to_name, params, status, attempts, related_type, related_id, created_at, sent_at, next_attempt_at, last_error'

export function notificationView(row: NotificationRow): api.NotificationView {
  return {
    id: row.id, type: row.type, label: api.notificationLabel(row.type), toEmail: row.to_email, toName: row.to_name,
    status: row.status, attempts: row.attempts, relatedType: row.related_type, relatedId: row.related_id,
    createdAt: row.created_at, sentAt: row.sent_at, nextAttemptAt: row.next_attempt_at, lastError: row.last_error,
  }
}

function cursorOf(row: { created_at: number; id: string }): string {
  return btoa(JSON.stringify([row.created_at, row.id])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function readCursor(value: string | undefined): [number, string] | null {
  if (!value) return null
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
    const decoded = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='))) as unknown
    if (Array.isArray(decoded) && Number.isSafeInteger(decoded[0]) && api.uuidSchema.safeParse(decoded[1]).success) {
      return [decoded[0] as number, decoded[1] as string]
    }
  } catch { /* refused below */ }
  throw new ApiError('validation_failed', 'cursor is invalid')
}

function stateChanged(message: string): ApiError {
  return new ApiError('conflict', message, undefined, { reason: 'state_changed' })
}

function audit(c: Context<AppEnv>, now: number, orgId: string, action: string, details: Record<string, unknown>, targetId: string | null = null) {
  const auth = c.get('auth')
  return insertAudit(c.env.DB, {
    occurredAt: now, orgId, actorUserId: auth.user.id, actorEmail: auth.user.email, authMethod: auth.authMethod,
    action, targetType: 'notification', targetId, result: 'success', ip: clientIp(c), userAgent: userAgent(c), details,
  })
}

/** `ids` as a JSON array for `json_each`, so a list of any length binds as one value. */
const idsJson = (ids: readonly string[]) => JSON.stringify([...new Set(ids)])

async function heldRows(db: D1Database, orgId: string, ids: readonly string[]): Promise<NotificationRow[]> {
  const { results } = await db.prepare(
    `SELECT ${COLUMNS} FROM notifications WHERE org_id = ? AND status = 'held' AND id IN (SELECT value FROM json_each(?))
     ORDER BY created_at, id`,
  ).bind(orgId, idsJson(ids)).all<NotificationRow>()
  return results
}

export function notificationRoutes(deps: AppDeps) {
  const routes = new Hono<AppEnv>()
  const outbox = (c: Context<AppEnv>) => ({ db: c.env.DB, env: c.env, now: deps.now })

  routes.get('/:orgId/notifications', async (c) => {
    const orgId = c.req.param('orgId')
    const query = api.notificationListQuerySchema.safeParse(c.req.query())
    if (!query.success) throw new ApiError('validation_failed', 'status must be held or failed, relatedId a UUID, and limit 1–200')
    const limit = query.data.limit
    const cursor = readCursor(query.data.cursor)
    // Failed for good: no retry left. A failed message that will be tried again isn't listed.
    const status = query.data.status === 'held' ? "status = 'held'" : "status = 'failed' AND next_attempt_at IS NULL"
    const { results } = await c.env.DB.prepare(
      `SELECT ${COLUMNS} FROM notifications WHERE org_id = ?1 AND ${status} AND (?5 IS NULL OR related_id = ?5)
         AND (?2 IS NULL OR created_at < ?2 OR (created_at = ?2 AND id < ?3))
       ORDER BY created_at DESC, id DESC LIMIT ?4`,
    ).bind(orgId, cursor?.[0] ?? null, cursor?.[1] ?? null, limit + 1, query.data.relatedId ?? null).all<NotificationRow>()
    const page = results.slice(0, limit)
    return c.json({ items: page.map(notificationView), nextCursor: results.length > limit ? cursorOf(page.at(-1)!) : null })
  })

  // Releasing held mail needs the hold off first: while it is on, holder mail stays back however it is queued.
  routes.post('/:orgId/notifications/release', async (c) => {
    const input = await readJson(c, api.releaseNotificationsRequestSchema)
    const orgId = c.req.param('orgId')
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/notifications/release', input)
    if (mutation.replay) return mutation.replay
    const db = c.env.DB
    const org = await db.prepare("SELECT settings FROM orgs WHERE id = ? AND status = 'active'").bind(orgId).first<{ settings: string }>()
    if (!org) throw notFound('Company not found')
    if (orgSettings(org.settings).notifications.hold) {
      throw new ApiError('invariant_violation', 'Turn off the holder-mail hold first', undefined, {
        violations: [{ code: 'HOLD_ON', message: 'Turn off the holder-mail hold first' }],
      })
    }
    const ids = [...new Set(input.ids)]
    const now = deps.now()
    const current = await heldRows(db, orgId, ids)
    if (current.length !== ids.length) throw stateChanged('One or more messages are no longer held')
    const body: api.NotificationItems = { items: current.map((row) => notificationView({ ...row, status: 'queued', next_attempt_at: now })) }
    const held = "org_id = ?1 AND status = 'held' AND id IN (SELECT value FROM json_each(?2))"
    try {
      const replay = await commitIdempotent(db, mutation, [
        db.prepare("INSERT INTO batch_assertions (ok) SELECT COALESCE(json_extract(settings, '$.notifications.hold'), 1) = 0 FROM orgs WHERE id = ?").bind(orgId),
        db.prepare(`INSERT INTO batch_assertions (ok) SELECT COUNT(*) = ?3 FROM notifications WHERE ${held}`).bind(orgId, idsJson(ids), ids.length),
        db.prepare(
          `UPDATE notifications SET status = 'queued', held_reason = NULL, released_by = ?3, released_at = ?4, next_attempt_at = ?4,
             updated_at = ?4
           WHERE ${held}`,
        ).bind(orgId, idsJson(ids), c.get('auth').user.id, now),
        audit(c, now, orgId, 'notifications.released', { count: ids.length, ids }),
      ], 200, body, now)
      if (replay) return replay
    } catch (error) {
      if (error instanceof Error && error.message.includes('batch assertion failed')) throw stateChanged('The hold or the held messages changed; refresh and try again')
      throw error
    }
    await deliverSoon(outbox(c), ids, c.env.WAIT_UNTIL)
    return c.json(body)
  })

  routes.post('/:orgId/notifications/discard', async (c) => {
    const input = await readJson(c, api.discardNotificationsRequestSchema)
    const orgId = c.req.param('orgId')
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/notifications/discard', input)
    if (mutation.replay) return mutation.replay
    const db = c.env.DB
    const ids = [...new Set(input.ids)]
    const now = deps.now()
    const current = await heldRows(db, orgId, ids)
    if (current.length !== ids.length) throw stateChanged('One or more messages are no longer held')
    const body: api.NotificationItems = { items: current.map((row) => notificationView({ ...row, status: 'cancelled' })) }
    const held = "org_id = ?1 AND status = 'held' AND id IN (SELECT value FROM json_each(?2))"
    try {
      const replay = await commitIdempotent(db, mutation, [
        db.prepare(`INSERT INTO batch_assertions (ok) SELECT COUNT(*) = ?3 FROM notifications WHERE ${held}`).bind(orgId, idsJson(ids), ids.length),
        db.prepare(
          `UPDATE notifications SET status = 'cancelled', held_reason = NULL, released_by = ?3, released_at = ?4, updated_at = ?4
           WHERE ${held}`,
        ).bind(orgId, idsJson(ids), c.get('auth').user.id, now),
        audit(c, now, orgId, 'notifications.discarded', { count: ids.length, ids, reason: input.reason }),
      ], 200, body, now)
      if (replay) return replay
    } catch (error) {
      if (error instanceof Error && error.message.includes('batch assertion failed')) throw stateChanged('One or more messages are no longer held')
      throw error
    }
    return c.json(body)
  })

  // Resending a message that failed for good queues a new one with the same content; the failed one stays as it was.
  routes.post('/:orgId/notifications/:id/resend', async (c) => {
    const orgId = c.req.param('orgId')
    const failedId = c.req.param('id')
    if (!api.uuidSchema.safeParse(failedId).success) throw notFound('Message not found')
    const mutation = await prepareIdempotency(c, orgId, 'POST /api/orgs/:orgId/notifications/:id/resend', { id: failedId })
    if (mutation.replay) return mutation.replay
    const db = c.env.DB
    const failed = await db.prepare(`SELECT ${COLUMNS} FROM notifications WHERE org_id = ? AND id = ?`).bind(orgId, failedId).first<NotificationRow>()
    if (!failed) throw notFound('Message not found')
    if (failed.status !== 'failed' || failed.next_attempt_at !== null) throw stateChanged('The message is no longer failed')
    if (!(api.NOTIFICATION_TYPES as readonly string[]).includes(failed.type)) {
      throw new ApiError('invariant_violation', 'Cap Table no longer sends this kind of message', undefined, {
        violations: [{ code: 'NOT_RESENDABLE', message: 'Cap Table no longer sends this kind of message' }],
      })
    }
    const type = failed.type as api.NotificationType
    const org = await db.prepare("SELECT settings FROM orgs WHERE id = ? AND status = 'active'").bind(orgId).first<{ settings: string }>()
    if (!org) throw notFound('Company not found')
    const now = deps.now()
    const resend = prepareNotification(db, now, {
      orgId, type, toEmail: failed.to_email, toName: failed.to_name, params: checkParams(type, JSON.parse(failed.params)),
      dedupeKey: `resend:${failed.id}`, relatedType: failed.related_type, relatedId: failed.related_id,
    })
    // Holder mail is held again while the hold is on, as any new holder message is.
    const held = api.HOLDER_NOTIFICATION_TYPES.includes(type) && orgSettings(org.settings).notifications.hold
    const body = notificationView({
      ...failed, id: resend.id, status: held ? 'held' : 'queued', attempts: 0, created_at: now, sent_at: null,
      next_attempt_at: held ? null : now, last_error: null,
    })
    try {
      const replay = await commitIdempotent(db, mutation, [
        db.prepare("INSERT INTO batch_assertions (ok) SELECT COUNT(*) = 1 FROM notifications WHERE id = ? AND status = 'failed' AND next_attempt_at IS NULL")
          .bind(failed.id),
        // The view says held or queued: the hold must still be as read (only holder mail depends on it).
        ...(api.HOLDER_NOTIFICATION_TYPES.includes(type) ? [
          db.prepare("INSERT INTO batch_assertions (ok) SELECT (COALESCE(json_extract(settings, '$.notifications.hold'), 1) <> 0) = ? FROM orgs WHERE id = ?")
            .bind(held ? 1 : 0, orgId),
        ] : []),
        resend.statement,
        db.prepare("INSERT INTO batch_assertions (ok) SELECT COUNT(*) = 1 FROM notifications WHERE org_id = ? AND id = ?").bind(orgId, resend.id),
        audit(c, now, orgId, 'notifications.resent', { failedId: failed.id, resendId: resend.id }, failed.id),
      ], 200, body, now)
      if (replay) return replay
    } catch (error) {
      if (error instanceof Error && error.message.includes('batch assertion failed')) throw stateChanged('This message was already resent, or the hold changed; refresh and try again')
      throw error
    }
    await deliverSoon(outbox(c), [resend.id], c.env.WAIT_UNTIL)
    return c.json(body)
  })

  return routes
}

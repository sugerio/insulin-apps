import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { api } from '../../src/app/shared/index.ts'
import { type LocalD1, openLocalD1 } from '../../src/local-d1.ts'
import { appRequestWithDatabase } from '../support/server-harness.ts'
import { CONSOLE_ORGANIZATION_ID, OWNER, OWNER_USER_ID, READER } from '../support/ledger-helpers.ts'
import { readMigrations } from './helpers.ts'

// A company made before this release, upgraded the way the deploy upgrades it: migrations 0000 to 0005, the company as
// that release wrote it (its settings without the newer keys, payment instructions saved the old way, an EIN), then
// 0006 and 0007 on top. What existing companies get is the design's upgrade table: holder mail held, due work off the
// tick, the holder window and the approved staff check off, the payment instructions as their first ACTIVE version, and
// the EIN masked for those who don't manage the cap table.

const BREAKPOINT = '--> statement-breakpoint'
const MIGRATIONS = readMigrations()
const FIRST_NEW = MIGRATIONS.findIndex((migration) => migration.tag === '0006_parity')
const ORG_ID = '20000000-0000-4000-8000-0000000000a1'
const SAVED_AT = Date.UTC(2026, 8, 1)
const DETAILS = {
  bankName: 'Example Bank', beneficiaryName: 'Acme Robotics, Inc.', beneficiaryAddress: '400 Harbor Way, Oakland, CA',
  accountNumber: '000123456789', routingNumber: '011000015', referenceFormat: 'EX-<grant>',
}

const opened: LocalD1[] = []
// The console's identity headers count only in console mode, as on insulinapps.com (not the preview's stand-in).
beforeEach(() => {
  process.env.SUGER_ACCESS_MODE = 'console'
})
afterEach(() => {
  for (const db of opened.splice(0)) db.close()
  delete process.env.SUGER_ACCESS_MODE
})

async function apply(db: LocalD1, migrations: { sql: string }[]) {
  for (const migration of migrations) {
    for (const statement of migration.sql.split(BREAKPOINT)) {
      if (statement.trim()) await db.prepare(statement).run()
    }
  }
}

/** The database as the release before this one left it, with one company in it, then upgraded. */
async function upgraded(): Promise<D1Database> {
  const db = await openLocalD1(':memory:')
  opened.push(db)
  expect(FIRST_NEW).toBeGreaterThan(0)
  await apply(db, MIGRATIONS.slice(0, FIRST_NEW))
  await db.batch([
    db.prepare('INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .bind(OWNER_USER_ID, 'owner@example.test', 'Owner Example', SAVED_AT, SAVED_AT),
    db.prepare(
      `INSERT INTO orgs (id, console_organization_id, org_key, slug, status, legal_name, display_name, ein, settings, created_at, updated_at)
       VALUES (?, ?, 'acme-robotics', 'acme-robotics', 'active', 'Acme Robotics, Inc.', 'Acme Robotics', '12-3456789', ?, ?, ?)`,
    ).bind(ORG_ID, CONSOLE_ORGANIZATION_ID, JSON.stringify({ companyContact: { name: 'Equity team', email: 'equity@example.test' } }), SAVED_AT, SAVED_AT),
    db.prepare('INSERT INTO ledger_heads (org_id, seq, genesis_hash, head_hash, updated_at) VALUES (?, 0, ?, NULL, ?)')
      .bind(ORG_ID, 'a'.repeat(64), SAVED_AT),
    db.prepare('INSERT INTO payment_instructions (org_id, details, updated_by, updated_at) VALUES (?, ?, ?, ?)')
      .bind(ORG_ID, JSON.stringify(DETAILS), OWNER_USER_ID, SAVED_AT),
  ])
  await apply(db, MIGRATIONS.slice(FIRST_NEW))
  return db as unknown as D1Database
}

async function read<T>(db: D1Database, path: string, identity: Record<string, string>): Promise<T> {
  const response = await appRequestWithDatabase(db, path, {}, identity)
  expect(response.status, await response.clone().text()).toBe(200)
  return response.json() as Promise<T>
}

describe('a company made before this release', () => {
  it('keeps holder mail held, due work off the tick, and the holder window and staff check off', async () => {
    const db = await upgraded()
    const org = await read<api.Org>(db, `/api/orgs/${ORG_ID}`, OWNER)
    expect(org.settings.notifications.hold).toBe(true)
    expect(org.settings.dueWork.onTick).toBe(false)
    expect(org.settings.access.holderWindow).toBe(false)
    expect(org.settings.incident.readOnly).toBe(false)
    expect(org.frozen).toBeNull()
    const staff = await read<api.ApprovedStaff>(db, `/api/orgs/${ORG_ID}/approved-staff`, OWNER)
    expect(staff.enabled).toBe(false)
  })

  it('turns its payment instructions into their first ACTIVE version, decided by whoever saved them', async () => {
    const db = await upgraded()
    const view = await read<api.PaymentInstructionsResponse>(db, `/api/orgs/${ORG_ID}/payment-instructions`, OWNER)
    expect(view.active).toMatchObject({ status: 'ACTIVE', details: DETAILS, proposedById: OWNER_USER_ID, proposedAt: SAVED_AT, decidedAt: SAVED_AT, version: 1 })
    expect(view.proposed).toBeNull()
    expect(view.history).toEqual([])
  })

  it('masks its EIN for someone who only views the cap table', async () => {
    const db = await upgraded()
    expect((await read<api.Org>(db, `/api/orgs/${ORG_ID}`, READER)).ein).toBe('••-•••6789')
  })
})

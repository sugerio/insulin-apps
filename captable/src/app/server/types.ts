import type { AppRole } from '@fours/app/server'
import type { api } from '#shared'
import type { AppConfig } from './lib/config.ts'
import type { PortalMatch, ResolvedOrg } from './lib/access/resolve.ts'
import type { MetricsEnv } from './lib/usage-metrics.ts'
import type { MailEnv } from './lib/notifications/relay.ts'
import type { MembersEnv } from './lib/access/members.ts'
import type { EsignEnv } from './lib/esign/connection.ts'
import type { TickBudget } from './lib/jobs/tick.ts'

export interface AuthContext {
  user: { id: string; email: string | null; displayName: string | null }
  /** The opaque organization id supplied by the Insulin console for this request. */
  consoleOrganizationId: string
  consoleRole: AppRole
  /** The effective permissions (`readPlatformGrant`): the role's, narrowed by a custom role. Access follows these, not the role. */
  permissions: ReadonlySet<api.Permission>
  /** Who sent the request: a person in the browser, an AI agent (MCP) or an API client. */
  accessVia: api.AccessVia
  preview: boolean
  authMethod: 'console'
  /** Holds `captable.manage`: records changes, and sees what only those who manage the cap table see (unmasked EIN, Pulley ids). */
  fullAccess: boolean
  /** An app admin (`api.isAppAdmin`): may use the `adminOnly` routes and commands. */
  appAdmin: boolean
  orgAccess: Map<string, ResolvedOrg>
  portalMatches: PortalMatch[]
}

export interface AppDeps {
  now: () => number
  runImportBatch: (db: D1Database, statements: D1PreparedStatement[], batchIndex: number) => Promise<unknown[]>
  /** The scheduled tick's time budget (`lib/jobs/tick.ts`): 20 seconds of wall clock. */
  tickBudget: () => TickBudget
}

export type AppEnv = {
  /**
   * The D1 database, and the platform's addresses for the hourly usage report, the mail relay and the member endpoints
   * (router.ts): absent in the local preview and in tests.
   */
  Bindings: {
    DB: D1Database
    /**
     * The key ring that seals the credentials and tax ids Cap Table keeps (`lib/seal.ts`): `v<n>:<base64 32-byte key>`
     * entries, comma-separated. A platform secret (`insulin.credentialKey`); absent in the local preview and most tests.
     */
    CAPTABLE_SEAL_KEY?: string
    /** The request's waitUntil, when the runtime gives one: mail a change queued is sent after the response. */
    WAIT_UNTIL?: (work: Promise<unknown>) => void
  } & MetricsEnv & MailEnv & MembersEnv & EsignEnv
  Variables: {
    config: AppConfig
    auth: AuthContext
    org: ResolvedOrg
  }
}

import { Hono, type MiddlewareHandler } from 'hono'
import { requestConfig } from './lib/config.ts'
import { isScheduleTick, resolveCurrentIdentity } from './lib/identity.ts'
import { ApiError, forbidden, logError, notFound } from './lib/http.ts'
import { runTick, wallClockBudget } from './lib/jobs/tick.ts'
import { accessMeetsMinimum } from './lib/access/resolve.ts'
import { routeGuard } from './middleware/route-guard.ts'
import { requireSameOrigin } from './middleware/same-origin.ts'
import { securityHeaders } from './middleware/security-headers.ts'
import { commandRoutes } from './routes/commands.ts'
import { documentRoutes, portalDocumentRoutes } from './routes/documents.ts'
import { ledgerAdminRoutes, ledgerWriteRoutes } from './routes/ledger-admin.ts'
import { catalogRoutes } from './routes/catalog.ts'
import { meRoutes } from './routes/me.ts'
import { orgRoutes as orgWriteRoutes } from './routes/orgs.ts'
import { notificationRoutes } from './routes/notifications.ts'
import { paymentInstructionRoutes } from './routes/payment-instructions.ts'
import { orgRoutes as orgReadRoutes, portalRoutes, readRoutes } from './routes/reads.ts'
import { reportRoutes } from './routes/reports.ts'
import { stakeholderRoutes } from './routes/stakeholders.ts'
import { orgAdminLinkRoutes } from './routes/admin.ts'
import { archiveExportRoutes, archiveImportRoutes } from './routes/archive.ts'
import { importRoutes } from './routes/imports.ts'
import { signatoryRoutes } from './routes/signatories.ts'
import { esignConnectionRoutes } from './routes/esign-connection.ts'
import { taxFormRoutes } from './routes/tax-forms.ts'
import { portalTaxRoutes, taxIdRoutes } from './routes/tax-ids.ts'
import { esignTemplateRoutes } from './routes/esign-templates.ts'
import { esignEnvelopeRoutes } from './routes/esign-envelopes.ts'
import { signingRoutes } from './routes/signing.ts'
import { transferRoutes, useTransfer } from './routes/transfers.ts'
import type { AppDeps, AppEnv } from './types.ts'

export function createDeps(options: Partial<AppDeps> = {}): AppDeps {
  return {
    now: options.now ?? Date.now,
    runImportBatch: options.runImportBatch ?? ((db, statements) => db.batch(statements)),
    tickBudget: options.tickBudget ?? (() => wallClockBudget()),
  }
}

// A preview writes nothing; a one-time file link is checked, when issued and used, as the route it stands for, so a
// View-only person may ask for a download link.
function isReadOnlyMutation(method: string, path: string): boolean {
  return method === 'POST' && /^\/api\/orgs\/[^/]+\/(?:vesting-terms\/preview|transfers)$/.test(path)
}

export function createApp(options: Partial<AppDeps> & { enforceSameOrigin?: boolean } = {}) {
  const deps = createDeps(options)
  const app = new Hono<AppEnv>()

  app.use('*', securityHeaders())
  app.use('*', async (c, next) => {
    c.set('config', requestConfig(c.req.raw))
    await next()
  })

  app.get('/api/health', (c) => c.json({ ok: true, service: 'cap-table' }))

  // The platform's tick, every five minutes (package.json `insulin.scheduled`): due work, the daily checks,
  // housekeeping and the hourly usage report (lib/jobs/tick.ts), within 20 seconds. Only the tick passes: a request
  // with a member's, an API client's or an agent's identity, or without `x-suger-access-via: schedule`, is refused. It
  // carries no identity and no Origin, so it comes before both checks; it is never in the catalog (which lists the
  // route table).
  app.post('/api/scheduled', async (c) => {
    if (!isScheduleTick(c.req.raw)) throw forbidden('Only the platform can call this')
    const result = await runTick({ db: c.env.DB, env: c.env, config: c.get('config'), now: deps.now, budget: deps.tickBudget() })
    return c.json(result)
  })

  // A one-time file link, from an AI app's own HTTP tool (routes/transfers.ts): a public path (package.json
  // `insulin.publicPaths`), so it carries no identity and no Origin, and comes before both checks. Its token stands for
  // one call of a route, which goes through this app again, as the person who asked for the link.
  app.all('/api/transfers/:id', (c) => useTransfer(c, deps, app))

  if (options.enforceSameOrigin ?? !import.meta.env.DEV) {
    app.use('/api/*', requireSameOrigin())
  }
  app.use('/api/*', async (c, next) => {
    const auth = await resolveCurrentIdentity(c.req.raw, c.env.DB, deps.now())
    if (!auth) {
      return c.json({ error: 'Open this app from the Insulin console' }, 401)
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)
      && !isReadOnlyMutation(c.req.method, c.req.path)
      && auth.fullAccess
      && !auth.user.email) {
      throw new ApiError('forbidden', 'Add an e-mail address to your console profile before making changes')
    }
    c.set('auth', auth)
    await next()
  })

  const requireCompany: MiddlewareHandler<AppEnv> = async (c, next) => {
    const org = c.get('auth').orgAccess.get(c.req.param('orgId')!)
    if (!org) throw notFound('Company not found')
    if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)
      && !isReadOnlyMutation(c.req.method, c.req.path)
      && !accessMeetsMinimum(org.access, 'admin_rw')) {
      throw new ApiError('forbidden', 'You have view-only access')
    }
    c.set('org', org)
    await next()
  }
  app.use('/api/orgs/:orgId', requireCompany)
  app.use('/api/orgs/:orgId/*', requireCompany)

  // Ledger verification and the company import: only for those who record changes.
  const requireManage: MiddlewareHandler<AppEnv> = async (c, next) => {
    if (!c.get('auth').fullAccess) {
      throw new ApiError('forbidden', 'Your role can view the cap table but not change it')
    }
    await next()
  }
  app.use('/api/admin/*', requireManage)
  app.use('/api/import/*', requireManage)
  app.use('/api/archive-imports', requireManage)
  app.use('/api/archive-imports/*', requireManage)
  app.use('/api/portal/*', async (c, next) => {
    if (c.get('auth').portalMatches.length === 0) throw notFound()
    await next()
  })
  // App-admin-only routes, what stays in a browser (shared/api/browser-only.ts) and the freeze, after the company check.
  app.use('/api/*', routeGuard(deps))

  app.route('/api/me', meRoutes(deps))
  app.route('/api/signing', signingRoutes(deps))
  app.route('/api/catalog', catalogRoutes())
  app.route('/api/import', importRoutes(deps))
  app.route('/api/archive-imports', archiveImportRoutes(deps))
  app.route('/api/orgs', orgWriteRoutes(deps))
  app.route('/api/orgs', notificationRoutes(deps))
  app.route('/api/orgs', orgReadRoutes(deps))
  app.route('/api/orgs/:orgId', orgAdminLinkRoutes(deps))
  app.route('/api/orgs/:orgId', signatoryRoutes(deps))
  app.route('/api/orgs/:orgId', esignConnectionRoutes(deps))
  app.route('/api/orgs/:orgId', esignTemplateRoutes(deps))
  app.route('/api/orgs/:orgId', esignEnvelopeRoutes(deps))
  app.route('/api/orgs/:orgId/stakeholders', stakeholderRoutes(deps))
  app.route('/api/orgs/:orgId', documentRoutes(deps))
  app.route('/api/orgs/:orgId', transferRoutes(deps))
  app.route('/api/orgs/:orgId', taxIdRoutes(deps))
  app.route('/api/orgs/:orgId', taxFormRoutes(deps))
  app.route('/api/orgs/:orgId', archiveExportRoutes(deps))
  app.route('/api/orgs/:orgId', paymentInstructionRoutes(deps))
  app.route('/api/orgs/:orgId', commandRoutes(deps))
  app.route('/api/orgs/:orgId', ledgerWriteRoutes(deps))
  app.route('/api/orgs/:orgId', readRoutes(deps))
  app.route('/api/orgs/:orgId', reportRoutes(deps))
  app.route('/api/portal', portalDocumentRoutes(deps))
  app.route('/api/portal', portalRoutes(deps))
  app.route('/api/portal', portalTaxRoutes(deps))
  app.route('/api/admin', ledgerAdminRoutes(deps))
  app.all('/api/*', () => { throw notFound('Unknown API route') })

  app.onError((error, c) => {
    if (error instanceof ApiError) return error.toResponse()
    logError('unhandled_error', error, { method: c.req.method, route: c.req.routePath || 'unmatched' })
    return new ApiError('internal', 'Something went wrong').toResponse()
  })
  return app
}

import { afterEach, describe, expect, it } from 'vitest'
import { api } from '../../src/app/shared/index.ts'
import { consoleHeaders } from '../support/server-harness.ts'
import { getJson, readHarness, type ReadHarness } from '../support/read-helpers.ts'

let harness: ReadHarness | undefined
afterEach(async () => { await harness?.close(); harness = undefined })

const NEW_HOLDER = { kind: 'individual', displayName: 'Synthetic Holder', relationship: 'investor', emails: [] }
const ADMIN_MCP = consoleHeaders({ userId: 'admin-user', role: 'ADMIN', email: 'admin@example.test', name: 'Admin Example', via: 'mcp' })
const ADMIN_API = consoleHeaders({ userId: 'admin-user', role: 'ADMIN', email: 'admin@example.test', name: 'Admin Example', via: 'api' })

async function refusal(response: Response): Promise<{ status: number; code: string; message: string }> {
  const body = await response.json() as { error?: { code: string; message: string } }
  return { status: response.status, code: body.error?.code ?? '', message: body.error?.message ?? '' }
}

describe('app-admin-only routes', () => {
  it('tells /api/me who is an app admin: ADMIN and OWNER with captable.manage, never EDITOR or a custom role', async () => {
    harness = await readHarness()
    for (const identity of [harness.owner, harness.admin]) {
      expect(await getJson(harness, identity, '/api/me')).toMatchObject({ appAdmin: true })
    }
    expect(await getJson(harness, harness.editor, '/api/me')).toMatchObject({ appAdmin: false })
    expect(await getJson(harness, harness.reader, '/api/me')).toMatchObject({ appAdmin: false })
    const viewOnlyAdmin = consoleHeaders({ userId: 'custom-user', role: 'ADMIN', permissions: 'captable.view', email: 'custom@example.test', name: 'Custom Example' })
    expect(await getJson(harness, viewOnlyAdmin, '/api/me')).toMatchObject({ appAdmin: false, access: 'admin_ro' })
  })

  it('refuses an EDITOR every app-admin-only route before reading its body, and lets an ADMIN through to it', async () => {
    harness = await readHarness()
    const adminOnly = api.ROUTE_TABLE.filter((route) => route.adminOnly)
    expect(adminOnly.map((route) => route.id)).toEqual(expect.arrayContaining([
      'createAdminLink', 'removeAdminLink', 'proposePaymentInstructions', 'confirmPaymentInstructions', 'confirmExpiryRun',
      'cancelScheduledTermination', 'extendExerciseDeadline', 'setPlanTerms', 'mergeStakeholders', 'reverseCommand',
    ]))
    for (const route of adminOnly) {
      const path = route.path.replace(':orgId', harness.orgId).replace(/:([A-Za-z]+)/g, (_m, name: string) => name === 'runId' ? '1' : '00000000-0000-4000-8000-000000000009')
      const body = route.method === 'GET' ? undefined : {}
      const refused = await refusal(await harness.api(route.method, path, harness.editor, body))
      expect.soft(refused, route.id).toMatchObject({ status: 403, code: 'forbidden', message: 'Only an app admin can do this' })
      const allowed = await harness.api(route.method, path, harness.admin, body)
      expect.soft(allowed.status, route.id).not.toBe(403)
    }
  }, 30_000)
})

describe('what stays in a browser', () => {
  it('refuses an AI agent or API client the browser-only routes with the reason, even as an app admin', async () => {
    harness = await readHarness()
    for (const identity of [ADMIN_MCP, ADMIN_API]) {
      const refused = await refusal(await harness.api('POST', harness.path('/admin-links'), identity, {
        email: 'linked@example.test', stakeholderId: harness.id('S04'), source: 'admin',
      }))
      expect(refused).toMatchObject({ status: 403, code: 'forbidden', message: api.browserOnlyReason('createAdminLink') })
    }
    const via = consoleHeaders({ userId: 'admin-user', role: 'ADMIN', email: 'admin@example.test', name: 'Admin Example', via: 'something-new' })
    expect((await refusal(await harness.api('POST', harness.path('/admin-links'), via, {}))).status).toBe(403)
    const browser = await harness.api('POST', harness.path('/admin-links'), harness.admin, {})
    expect(browser.status).toBe(400)
  })

  it("refuses an AI agent the fields that change someone's access, and keeps the body for the handler", async () => {
    harness = await readHarness()
    const signIn = await refusal(await harness.api('POST', harness.path('/stakeholders'), ADMIN_MCP, {
      ...NEW_HOLDER, emails: [{ email: 'holder.new@example.test' }],
    }))
    expect(signIn).toMatchObject({ status: 403, message: expect.stringContaining('Sign-in e-mails are added in a browser') })
    const counsel = await refusal(await harness.api('POST', harness.path('/stakeholders'), ADMIN_MCP, { ...NEW_HOLDER, outsideCounsel: true }))
    expect(counsel).toMatchObject({ status: 403, message: "Outside counsel's access is set in a browser." })

    const created = await harness.api('POST', harness.path('/stakeholders'), ADMIN_MCP, NEW_HOLDER)
    expect(created.status, await created.clone().text()).toBe(201)
    const holder = await created.json() as { id: string; version: number }
    const portal = await refusal(await harness.api('PATCH', harness.path(`/stakeholders/${holder.id}`), ADMIN_MCP, { version: holder.version, portalAccess: 'closed' }))
    expect(portal).toMatchObject({ status: 403, message: "Portal access and outside counsel's access are set in a browser." })

    const iso = await refusal(await harness.api('POST', harness.path('/commands/grant-equity-compensation'), ADMIN_MCP, { isoAttestations: {} }))
    expect(iso).toMatchObject({ status: 403, message: expect.stringContaining("An ISO's attestations") })
    const leaving = await refusal(await harness.api('POST', harness.path('/commands/terminate-stakeholder'), ADMIN_MCP, { futureAccessEmail: 'leaver@example.test' }))
    expect(leaving).toMatchObject({ status: 403, message: "A leaver's future sign-in e-mail is added in a browser." })
  })

  it('lists neither browser-only routes nor, for anyone but an app admin, app-admin-only routes in the catalog', async () => {
    harness = await readHarness()
    const ids = (catalog: api.ApiCatalog) => catalog.endpoints.map((endpoint) => `${endpoint.method} ${endpoint.path}`)
    const key = (id: string) => {
      const route = api.routeById(id)!
      return `${route.method} ${route.path.replace(/:([A-Za-z][A-Za-z0-9]*)/g, '{$1}')}`
    }
    const asAdmin = ids(await getJson<api.ApiCatalog>(harness, ADMIN_MCP, '/api/catalog'))
    const asEditor = ids(await getJson<api.ApiCatalog>(harness, consoleHeaders({ userId: 'editor-user', role: 'EDITOR', email: 'editor@example.test', name: 'Editor Example', via: 'mcp' }), '/api/catalog'))
    for (const id of Object.values(api.BROWSER_ONLY_ROUTES).flat()) {
      expect.soft(asAdmin, id).not.toContain(key(id))
      expect.soft(asEditor, id).not.toContain(key(id))
    }
    expect(asAdmin).toContain(key('reverseCommand'))
    expect(asEditor).not.toContain(key('reverseCommand'))
    expect(asEditor).toContain(key('createStakeholder'))
  })
})

describe("the company's EIN", () => {
  it('is masked for View-only, in the company and the company list, and shown to those who record changes', async () => {
    harness = await readHarness()
    await harness.db.prepare('UPDATE orgs SET ein = ?, version = version + 1 WHERE id = ?').bind('12-3456789', harness.orgId).run()
    const masked = '••-•••6789'
    expect((await getJson<api.Org>(harness, harness.reader, '')).ein).toBe(masked)
    expect((await getJson<api.OrgList>(harness, harness.reader, '/api/orgs')).items[0]?.ein).toBe(masked)
    expect((await getJson<api.Org>(harness, harness.editor, '')).ein).toBe('12-3456789')
    expect((await getJson<api.OrgList>(harness, harness.editor, '/api/orgs')).items[0]?.ein).toBe('12-3456789')
  })
})

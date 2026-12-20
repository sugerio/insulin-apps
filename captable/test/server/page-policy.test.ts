import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isPage, pageHeaders, type PageContext } from '../../src/app/server/page-policy.ts'

// The pages' security headers (page-policy.ts, applied by page-headers.ts): scripts only from this origin, Esign framed
// only while the company's connection is on, and no page framed by another site behind the gateway.

const HTML = 'text/html; charset=utf-8'
const ESIGN = 'https://esign.apps.example.test'
const context = (over: Partial<PageContext> = {}): PageContext => ({ esignOrigin: async () => null, viaGateway: true, ...over })
const directive = (csp: string, name: string) => csp.split('; ').find((entry) => entry.startsWith(`${name} `)) ?? ''
const policy = async (path: string, over: Partial<PageContext> = {}) => (await pageHeaders(path, HTML, context(over)))!['Content-Security-Policy']!

describe('page security headers', () => {
  it('apply to every page, holders\' included, never to the API or the built assets', async () => {
    for (const path of ['/', '/stakeholders', '/company', '/portal/orgs/x', '/docs/glossary']) expect(isPage(path), path).toBe(true)
    for (const path of ['/api', '/api/me', '/api/orgs/x/esign/connection', '/assets/index-abc.js']) {
      expect(isPage(path), path).toBe(false)
      expect(await pageHeaders(path, HTML, context()), path).toBeNull()
    }
    expect(await pageHeaders('/', 'application/json', context())).toBeNull()
  })

  it('load scripts, styles, data and connections only from this origin, with no eval and no plugins', async () => {
    const headers = (await pageHeaders('/', HTML, context()))!
    const csp = headers['Content-Security-Policy']!
    expect(directive(csp, 'default-src')).toBe("default-src 'self'")
    expect(directive(csp, 'script-src')).toBe("script-src 'self'")
    expect(directive(csp, 'connect-src')).toBe("connect-src 'self'")
    expect(directive(csp, 'object-src')).toBe("object-src 'none'")
    expect(directive(csp, 'base-uri')).toBe("base-uri 'none'")
    expect(directive(csp, 'form-action')).toBe("form-action 'self'")
    expect(csp).not.toMatch(/unsafe-eval/)
    expect(headers).toMatchObject({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-cache' })
  })

  it('frame Esign only while the company\'s connection is on, and never anything that isn\'t an origin', async () => {
    expect(directive(await policy('/stakeholders/1', { esignOrigin: async () => ESIGN }), 'frame-src')).toBe(`frame-src ${ESIGN}`)
    expect(directive(await policy('/stakeholders/1'), 'frame-src')).toBe("frame-src 'none'")
    expect(directive(await policy('/', { esignOrigin: async () => { throw new Error('D1 is unavailable') } }), 'frame-src')).toBe("frame-src 'none'")
    for (const loose of ['https://*', "https://esign.apps.example.test 'unsafe-inline'", 'https://esign.apps.example.test/path', 'javascript:alert(1)', 'https://a.example.test,https://b.example.test']) {
      const csp = await policy('/', { esignOrigin: async () => loose })
      expect(directive(csp, 'frame-src'), loose).toBe("frame-src 'none'")
      expect(() => new Headers({ 'Content-Security-Policy': csp }), loose).not.toThrow()
    }
  })

  it('refuse every framer behind the gateway, and leave the console\'s own preview to the console', async () => {
    expect(directive(await policy('/'), 'frame-ancestors')).toBe("frame-ancestors 'none'")
    const preview = await policy('/', { viaGateway: false })
    expect(directive(preview, 'frame-ancestors')).toBe('')
    expect(directive(preview, 'script-src')).toBe("script-src 'self'")
  })

  it('allow inline scripts only on the local dev server, for Vite\'s React Refresh preamble; never in a build', async () => {
    expect(directive(await policy('/', { dev: true }), 'script-src')).toBe("script-src 'self' 'unsafe-inline'")
    for (const built of [{}, { dev: false }]) expect(directive(await policy('/', built), 'script-src')).toBe("script-src 'self'")
  })

  it('are applied to every path by the Nitro middleware', () => {
    const config = readFileSync(new URL('../../nitro.config.ts', import.meta.url), 'utf8')
    expect(config).toContain("handlers: [{ route: '/**', middleware: true, handler: './src/app/server/page-headers.ts' }]")
  })
})

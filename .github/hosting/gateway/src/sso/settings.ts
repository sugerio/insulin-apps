// insulinapps.com/settings/sso (DESIGN.md §7): an organization's OWNERs claim and verify e-mail domains, add identity
// providers (SAML or OIDC) on verified domains, turn them off and on or delete them (never edit them), choose the role
// for new members and whether password and Google sign-in are off, and create SCIM tokens. Every write re-checks the
// OWNER role in its own statement, with the condition that makes it safe.
import type { Context } from '../context.ts'
import { isId, newId, randomToken, seal, sha256Hex } from '../crypto.ts'
import {
  PROVIDER_LIMIT, addProvider, claimDomain, domainOf, deleteProvider, disableProvider, enableProvider, findProvider, insertScimToken, listDomains,
  listProviders, listScimTokens, markDomainVerified, providerIdUsed, removeDomain, revokeScimToken as deleteScimToken, saveSsoSettings,
  ssoOrgSettings, verifiedElsewhere, type ProviderInput, type SsoDomainRow,
} from '../db/sso.ts'
import type { MembershipRow } from '../db/orgs.ts'
import { isPublicMailDomain } from '../owner-domain.ts'
import { field } from '../http/request.ts'
import { htmlResponse } from '../http/response.ts'
import { log } from '../log.ts'
import { ssoAddProviderPage, ssoSettingsPage, type AddProviderValues } from '../pages/sso.tsx'
import { notFoundPage } from '../pages/status.tsx'
import { canManageSso } from '../roles.ts'
import type { Session } from '../auth/session.ts'
import { cleanText, truncate } from '../validate.ts'
import { actorChanged, backTo, frame, memberOf, notAllowed, settingsOrg, type Problem } from '../orgs/orgs.ts'
import { connectionReady, providerDetails } from './flow.ts'
import { normalizeIssuer } from './oidc.ts'
import { parseCertificates } from './saml.ts'

export const DOMAIN_LIMIT = 20
export const SCIM_TOKEN_LIMIT = 10
const DNS_TIMEOUT_MS = 5000
const DOH_URL = 'https://cloudflare-dns.com/dns-query'

const NOTICES: Record<string, string> = {
  'domain-claimed': 'Domain added. Publish the DNS record below, then verify it.',
  'domain-verified': 'Domain verified.',
  'domain-removed': 'Domain removed.',
  'provider-added': 'Identity provider added.',
  'provider-disabled': 'Identity provider turned off.',
  'provider-enabled': 'Identity provider turned on.',
  'provider-deleted': 'Identity provider deleted.',
  'settings-saved': 'Sign-in settings saved.',
  'token-revoked': 'SCIM token revoked.',
}

export const NO_VERIFIED_DOMAIN = 'Verify a domain first: an identity provider signs in addresses of one verified domain.'
export const PROVIDERS_FULL = `At most ${PROVIDER_LIMIT} identity providers. Delete one to add another.`
export const NO_SECRET_KEY = 'Client secrets can\'t be stored until the operator sets GATEWAY_SECRET_KEY.'
const EXPIRED = 'This form has expired: start again.'
const NAME_MAX = 60

const HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

/** An e-mail domain as people type it, normalized (lower case, punycode, no trailing dot), or null. */
export function normalizeDomain(input: string): string | null {
  const text = input.trim().toLowerCase().replace(/^@/, '').replace(/\.$/, '')
  if (!text || /[\s/:@?#]/.test(text)) return null
  let host: string
  try {
    host = new URL(`http://${text}`).hostname
  } catch {
    return null
  }
  return HOSTNAME.test(host) && !/^[\d.]+$/.test(host) ? host : null
}

export function txtRecordName(domain: string): string {
  return `_insulin-apps.${domain}`
}

export function txtRecordValue(token: string): string {
  return `insulin-apps-verification=${token}`
}

/** The TXT strings published at `name`, over DNS-over-HTTPS (character strings of one record are joined). */
async function txtRecords(name: string): Promise<string[] | null> {
  try {
    const url = new URL(DOH_URL)
    url.searchParams.set('name', name)
    url.searchParams.set('type', 'TXT')
    const response = await fetch(url, { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(DNS_TIMEOUT_MS) })
    if (!response.ok) return null
    const data = await response.json<{ Status?: number; Answer?: { type?: number; data?: string }[] }>()
    if (data.Status !== 0) return data.Status === 3 ? [] : null
    return (data.Answer ?? []).filter((answer) => answer.type === 16 && typeof answer.data === 'string')
      .map((answer) => [...answer.data!.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((part) => part[1]!.replace(/\\(.)/g, '$1')).join('') || answer.data!)
  } catch {
    return null
  }
}

async function render(ctx: Context, session: Session, membership: MembershipRow, problem: Problem | null = null, newToken: string | null = null): Promise<Response> {
  const db = ctx.config.db
  const orgId = membership.org_id
  const [domains, providers, settings, tokens, chrome] = await Promise.all([
    listDomains(db, orgId), listProviders(db, orgId), ssoOrgSettings(db, orgId), listScimTokens(db, orgId), frame(ctx, session, membership),
  ])
  return htmlResponse(ssoSettingsPage(ctx, session, {
    orgId,
    orgName: membership.org_name,
    role: membership.role,
    active: chrome.active,
    domains,
    providers: providers.map((provider) => ({ ...provider, details: providerDetails(ctx, provider.id) })),
    required: settings?.sso_required === 1,
    defaultRole: settings?.sso_default_role ?? 'VIEWER',
    ownersCovered: await ownersCovered(ctx, orgId, domains, providers),
    tokens,
    newToken,
    secretKeyReady: ctx.config.secretKey !== null,
    scimUrl: `${ctx.scheme}//${ctx.config.domain}${ctx.portSuffix}/scim/v2`,
    notice: problem || newToken ? null : NOTICES[ctx.url.searchParams.get('notice') ?? ''] ?? null,
    error: problem?.error ?? null,
  }, chrome.shell), { status: problem?.status ?? (newToken ? 201 : 200) })
}

/** Whether every owner's address is in a domain the setting would cover: the form then warns to keep a session open. */
async function ownersCovered(ctx: Context, orgId: string, domains: SsoDomainRow[], providers: { domain: string | null; enabled: number }[]): Promise<boolean> {
  const covered = new Set(domains.filter((domain) => domain.verified_at !== null && providers.some((provider) => provider.enabled && provider.domain === domain.domain)).map((domain) => domain.domain))
  if (!covered.size) return false
  const { results } = await ctx.config.db.prepare("SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ?1 AND m.role = 'OWNER'")
    .bind(orgId).all<{ email: string }>()
  return results.length > 0 && results.every((row) => covered.has(domainOf(row.email)))
}

export async function ssoSettings(ctx: Context): Promise<Response> {
  const found = await settingsOrg(ctx)
  if (found instanceof Response) return found
  if (!canManageSso(found.membership.role)) return notAllowed(ctx, found.session)
  return render(ctx, found.session, found.membership)
}

/** The OWNER acting on `orgId`'s single sign-on, or the response to send instead. */
async function ownerOf(ctx: Context, orgId: string): Promise<{ session: Session; membership: MembershipRow } | Response> {
  const found = await memberOf(ctx, orgId)
  if (found instanceof Response) return found
  return canManageSso(found.membership.role) ? found : notAllowed(ctx, found.session)
}

export async function claimSsoDomain(ctx: Context, [orgId]: string[]): Promise<Response> {
  const found = await ownerOf(ctx, orgId!)
  if (found instanceof Response) return found
  const { session, membership } = found
  const problem = (error: string, status = 400) => render(ctx, session, membership, { error, status })
  const domain = normalizeDomain(field(ctx.form, 'domain'))
  if (!domain) return problem('Enter a domain, such as example.com.')
  if (isPublicMailDomain(domain)) return problem('Anyone can have an address at that provider, so it can\'t be claimed. Use your organization\'s own domain.')
  if (domain === ctx.config.domain || domain.endsWith(`.${ctx.config.domain}`)) return problem('That domain belongs to Insulin Apps itself.')
  const db = ctx.config.db
  if (await verifiedElsewhere(db, membership.org_id, domain)) return problem('Another organization has already verified that domain.', 409)
  if (!(await claimDomain(db, { orgId: membership.org_id, domain, token: randomToken(), actorId: session.user.id, now: ctx.now, limit: DOMAIN_LIMIT }))) {
    return (await actorChanged(ctx, session, membership))
      ?? problem(`That domain is already listed, or this organization has the most domains allowed (${DOMAIN_LIMIT}).`, 409)
  }
  log('sso_domain_claimed', { org: membership.org_id, by: session.user.id })
  return backTo(ctx, 'sso', membership.org_id, 'domain-claimed')
}

export async function verifySsoDomain(ctx: Context, [orgId]: string[]): Promise<Response> {
  const found = await ownerOf(ctx, orgId!)
  if (found instanceof Response) return found
  const { session, membership } = found
  const problem = (error: string, status = 400) => render(ctx, session, membership, { error, status })
  const db = ctx.config.db
  const domain = normalizeDomain(field(ctx.form, 'domain'))
  const claim = domain ? (await listDomains(db, membership.org_id)).find((row) => row.domain === domain) : undefined
  if (!claim || claim.verified_at !== null) return notFoundPage(ctx)
  const records = await txtRecords(txtRecordName(claim.domain))
  if (records === null) return problem('We couldn\'t look up the DNS record right now. Please try again in a minute.', 502)
  if (!records.includes(txtRecordValue(claim.token))) {
    return problem(`We didn't find the TXT record at ${txtRecordName(claim.domain)} yet. DNS changes can take a while to show; try again later.`, 409)
  }
  // The claim's token as read before the lookup: a claim removed and made again meanwhile has a new one.
  if (!(await markDomainVerified(db, { orgId: membership.org_id, domain: claim.domain, token: claim.token, actorId: session.user.id, now: ctx.now }))) {
    return (await actorChanged(ctx, session, membership)) ?? problem('Another organization has already verified that domain.', 409)
  }
  log('sso_domain_verified', { org: membership.org_id, by: session.user.id })
  return backTo(ctx, 'sso', membership.org_id, 'domain-verified')
}

export async function removeSsoDomain(ctx: Context, [orgId]: string[]): Promise<Response> {
  const found = await ownerOf(ctx, orgId!)
  if (found instanceof Response) return found
  const { session, membership } = found
  const domain = normalizeDomain(field(ctx.form, 'domain'))
  if (!domain || !(await removeDomain(ctx.config.db, membership.org_id, domain, session.user.id))) {
    const changed = await actorChanged(ctx, session, membership)
    if (changed) return changed
    // A domain's identity providers are deleted first, deliberately: every identity provider holds their ids.
    const using = domain ? (await listProviders(ctx.config.db, membership.org_id)).filter((provider) => provider.domain === domain).length : 0
    return using ? render(ctx, session, membership, { error: `Delete this domain's identity providers first: ${using} use it.`, status: 409 }) : notFoundPage(ctx)
  }
  log('sso_domain_removed', { org: membership.org_id, by: session.user.id })
  return backTo(ctx, 'sso', membership.org_id, 'domain-removed')
}

function httpsUrl(value: string): string | null {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash ? url.href : null
  } catch {
    return null
  }
}

/** The organization's verified domains, for the Add page's choice and the first check of Add. */
async function verifiedDomains(ctx: Context, orgId: string): Promise<string[]> {
  return (await listDomains(ctx.config.db, orgId)).filter((domain) => domain.verified_at !== null).map((domain) => domain.domain)
}

/** Why an owner can't add a provider to this organization now, or null. */
async function cantAdd(ctx: Context, orgId: string, protocol: 'saml' | 'oidc'): Promise<{ domains: string[]; problem: string | null }> {
  const domains = await verifiedDomains(ctx, orgId)
  if (!domains.length) return { domains, problem: NO_VERIFIED_DOMAIN }
  if ((await listProviders(ctx.config.db, orgId)).length >= PROVIDER_LIMIT) return { domains, problem: PROVIDERS_FULL }
  if (protocol === 'oidc' && !ctx.config.secretKey) return { domains, problem: NO_SECRET_KEY }
  return { domains, problem: null }
}

async function renderAdd(ctx: Context, session: Session, membership: MembershipRow, add: { id: string; protocol: 'saml' | 'oidc'; domains: string[]; values?: AddProviderValues; problem?: Problem | null }): Promise<Response> {
  const chrome = await frame(ctx, session, membership)
  return htmlResponse(ssoAddProviderPage(ctx, session, {
    orgId: membership.org_id,
    orgName: membership.org_name,
    role: membership.role,
    active: chrome.active,
    id: add.id,
    protocol: add.protocol,
    domains: add.domains,
    details: providerDetails(ctx, add.id),
    values: add.values ?? { name: '', domain: '', enabled: true, samlEntityId: '', samlSsoUrl: '', oidcIssuer: '', oidcClientId: '' },
    notice: null,
    error: add.problem?.error ?? null,
  }, chrome.shell), { status: add.problem?.status ?? 200 })
}

/**
 * GET /settings/sso/providers/new: the Add page. The provider's id exists before the provider does, since the identity
 * provider needs our entity ID, ACS URL or redirect URI (which carry it) before it gives its own details, and a provider
 * can't be edited afterwards. Reloading gives a new id; nothing is stored until Add.
 */
export async function newProviderForm(ctx: Context): Promise<Response> {
  const found = await settingsOrg(ctx)
  if (found instanceof Response) return found
  const { session, membership } = found
  if (!canManageSso(membership.role)) return notAllowed(ctx, session)
  const protocol = ctx.url.searchParams.get('protocol')
  if (protocol !== 'saml' && protocol !== 'oidc') return render(ctx, session, membership, { error: 'Choose SAML or OpenID Connect.', status: 400 })
  const { domains, problem } = await cantAdd(ctx, membership.org_id, protocol)
  if (problem) return render(ctx, session, membership, { error: problem, status: 409 })
  return renderAdd(ctx, session, membership, { id: newId(), protocol, domains })
}

/** The provider a form asks for, complete, or why not (the page's values kept, never the secret or certificates). */
async function readProvider(ctx: Context, id: string): Promise<{ input: ProviderInput } | { problem: string; values: AddProviderValues; protocol: 'saml' | 'oidc' } | { problem: string; values: null }> {
  const form = ctx.form
  const protocol = field(form, 'protocol')
  if (protocol !== 'saml' && protocol !== 'oidc') return { problem: 'Choose SAML or OpenID Connect.', values: null }
  const text = (name: string, max: number) => truncate(cleanText(field(form, name)), max)
  const values: AddProviderValues = {
    name: text('name', 200),
    domain: field(form, 'domain').trim().slice(0, 253),
    enabled: field(form, 'enabled') === 'on',
    samlEntityId: text('saml_entity_id', 500),
    samlSsoUrl: text('saml_sso_url', 2000),
    oidcIssuer: text('oidc_issuer', 500),
    oidcClientId: text('oidc_client_id', 500),
  }
  const kind: 'saml' | 'oidc' = protocol
  const problem = (message: string) => ({ problem: message, values, protocol: kind })
  const name = truncate(cleanText(field(form, 'name')), NAME_MAX + 1)
  if (!name) return problem('Name the identity provider, such as Employees.')
  if (name.length > NAME_MAX) return problem(`Keep the name to ${NAME_MAX} characters.`)
  const domain = normalizeDomain(values.domain)
  if (!domain) return problem('Choose the verified domain it signs in.')
  let input: ProviderInput = {
    id, protocol, name, domain, enabled: values.enabled, samlEntityId: null, samlSsoUrl: null, samlCertificates: null, oidcIssuer: null, oidcClientId: null,
    oidcClientSecret: null,
  }
  if (protocol === 'saml') {
    const samlSsoUrl = values.samlSsoUrl ? httpsUrl(values.samlSsoUrl) : null
    const pem = field(form, 'saml_certificate').slice(0, 20000)
    const samlCertificates = pem.trim() ? parseCertificates(pem) : null
    if (!values.samlEntityId) return problem('Fill in the identity provider\'s entity ID.')
    if (!samlSsoUrl) return problem('The identity provider\'s sign-in URL must be an https address.')
    if (!samlCertificates || !samlCertificates.length || samlCertificates.length > 2) return problem('Paste one or two certificates in PEM form (BEGIN CERTIFICATE … END CERTIFICATE).')
    input = { ...input, samlEntityId: values.samlEntityId, samlSsoUrl, samlCertificates }
  } else {
    const oidcIssuer = values.oidcIssuer ? normalizeIssuer(values.oidcIssuer) : null
    const secret = field(form, 'oidc_client_secret').trim().slice(0, 2000)
    if (!oidcIssuer) return problem('The issuer must be an https address without a query.')
    if (!values.oidcClientId) return problem('Fill in the client ID.')
    if (!secret) return problem('Fill in the client secret.')
    if (!ctx.config.secretKey) return problem(NO_SECRET_KEY)
    input = { ...input, oidcIssuer, oidcClientId: values.oidcClientId, oidcClientSecret: await seal(ctx.config.secretKey, 'oidc-client-secret', secret) }
  }
  return { input }
}

/**
 * POST /orgs/<org>/sso/providers: adds a complete provider in one guarded statement (db/sso.ts addProvider). With no
 * verified domain, it answers so before reading any field, so that refusal can be told apart from the role's, the
 * Origin check's and a missing route's.
 */
export async function addSsoProvider(ctx: Context, [orgId]: string[]): Promise<Response> {
  const found = await ownerOf(ctx, orgId!)
  if (found instanceof Response) return found
  const { session, membership } = found
  const refuse = (reason: string, error: string, status = 409) => {
    log('sso_provider_refused', { org: membership.org_id, by: session.user.id, reason })
    return render(ctx, session, membership, { error, status })
  }
  const domains = await verifiedDomains(ctx, membership.org_id)
  if (!domains.length) return refuse('no_verified_domain', NO_VERIFIED_DOMAIN)
  const id = field(ctx.form, 'id')
  if (!isId(id)) return refuse('expired', EXPIRED)
  const read = await readProvider(ctx, id)
  if ('problem' in read) {
    if (!read.values) return refuse('invalid', read.problem, 400)
    log('sso_provider_refused', { org: membership.org_id, by: session.user.id, reason: 'invalid' })
    return renderAdd(ctx, session, membership, { id, protocol: read.protocol, domains, values: read.values, problem: { error: read.problem, status: 400 } })
  }
  const { input } = read
  if (!(await addProvider(ctx.config.db, { orgId: membership.org_id, input, actorId: session.user.id, now: ctx.now }))) {
    const changed = await actorChanged(ctx, session, membership)
    if (changed) return changed
    if (await providerIdUsed(ctx.config.db, id)) return refuse('expired', EXPIRED)
    const now = await verifiedDomains(ctx, membership.org_id)
    if (!now.length) return refuse('no_verified_domain', NO_VERIFIED_DOMAIN)
    if (!now.includes(input.domain)) return refuse('domain', 'Choose one of this organization\'s verified domains.')
    const providers = await listProviders(ctx.config.db, membership.org_id)
    if (providers.length >= PROVIDER_LIMIT) return refuse('limit', PROVIDERS_FULL)
    return refuse('name', 'Another identity provider on that domain has this name. Choose another.')
  }
  log('sso_provider_added', { org: membership.org_id, by: session.user.id, provider: id, protocol: input.protocol, enabled: input.enabled })
  return backTo(ctx, 'sso', membership.org_id, 'provider-added')
}

/** The OWNER and the provider of their organization a Disable, Enable or Delete names, or the response instead. */
async function providerOf(ctx: Context, orgId: string, id: string) {
  const found = await ownerOf(ctx, orgId)
  if (found instanceof Response) return found
  const provider = await findProvider(ctx.config.db, found.membership.org_id, id)
  return provider ? { ...found, provider } : notFoundPage(ctx)
}

export async function disableSsoProvider(ctx: Context, [orgId, id]: string[]): Promise<Response> {
  const found = await providerOf(ctx, orgId!, id!)
  if (found instanceof Response) return found
  const { session, membership, provider } = found
  if (!(await disableProvider(ctx.config.db, membership.org_id, provider.id, session.user.id, ctx.now))) {
    // Already off changes nothing; anything else is the actor's standing.
    return (await actorChanged(ctx, session, membership)) ?? backTo(ctx, 'sso', membership.org_id, 'provider-disabled')
  }
  log('sso_provider_disabled', { org: membership.org_id, by: session.user.id, provider: provider.id })
  return backTo(ctx, 'sso', membership.org_id, 'provider-disabled')
}

export async function enableSsoProvider(ctx: Context, [orgId, id]: string[]): Promise<Response> {
  const found = await providerOf(ctx, orgId!, id!)
  if (found instanceof Response) return found
  const { session, membership, provider } = found
  const problem = (error: string) => render(ctx, session, membership, { error, status: 409 })
  if (provider.enabled) return backTo(ctx, 'sso', membership.org_id, 'provider-enabled')
  if (!provider.domain) return problem(`${provider.name} isn't tied to a domain: add a new provider on a verified domain, then delete this one.`)
  // Its settings can't change, so a provider missing any is replaced, not completed.
  if (!connectionReady(provider)) return problem(`${provider.name} is missing settings, so it can't be turned on. Add a new provider instead.`)
  if (!(await enableProvider(ctx.config.db, membership.org_id, provider.id, session.user.id, ctx.now))) {
    return (await actorChanged(ctx, session, membership)) ?? problem(`${provider.domain} isn't verified by this organization any more, so its identity providers can't be turned on.`)
  }
  log('sso_provider_enabled', { org: membership.org_id, by: session.user.id, provider: provider.id })
  return backTo(ctx, 'sso', membership.org_id, 'provider-enabled')
}

export async function deleteSsoProvider(ctx: Context, [orgId, id]: string[]): Promise<Response> {
  const found = await providerOf(ctx, orgId!, id!)
  if (found instanceof Response) return found
  const { session, membership, provider } = found
  if (!(await deleteProvider(ctx.config.db, membership.org_id, provider.id, session.user.id))) {
    return (await actorChanged(ctx, session, membership)) ?? notFoundPage(ctx)
  }
  log('sso_provider_deleted', { org: membership.org_id, by: session.user.id, provider: provider.id })
  return backTo(ctx, 'sso', membership.org_id, 'provider-deleted')
}

/** POST /orgs/<org>/sso/settings: the role for new members, and whether password and Google sign-in are off. */
export async function saveSsoOrgSettings(ctx: Context, [orgId]: string[]): Promise<Response> {
  const found = await ownerOf(ctx, orgId!)
  if (found instanceof Response) return found
  const { session, membership } = found
  const role = field(ctx.form, 'default_role')
  if (role !== 'EDITOR' && role !== 'VIEWER') return render(ctx, session, membership, { error: 'Choose the role new members get.', status: 400 })
  const required = field(ctx.form, 'sso_required') === 'on'
  if (!(await saveSsoSettings(ctx.config.db, { orgId: membership.org_id, role, required, actorId: session.user.id }))) {
    return (await actorChanged(ctx, session, membership))
      ?? (required ? render(ctx, session, membership, { error: 'Turn on an identity provider first.', status: 409 }) : notFoundPage(ctx))
  }
  log('sso_settings_saved', { org: membership.org_id, by: session.user.id, required, role })
  return backTo(ctx, 'sso', membership.org_id, 'settings-saved')
}

/** Creates a SCIM token and shows it once, on the page this POST renders. */
export async function createScimToken(ctx: Context, [orgId]: string[]): Promise<Response> {
  const found = await ownerOf(ctx, orgId!)
  if (found instanceof Response) return found
  const { session, membership } = found
  const name = truncate(cleanText(field(ctx.form, 'name')), 60)
  if (!name) return render(ctx, session, membership, { error: 'Name the token after the system that will use it.', status: 400 })
  const token = randomToken()
  if (!(await insertScimToken(ctx.config.db, { id: newId(), orgId: membership.org_id, name, tokenHash: await sha256Hex(token), actorId: session.user.id, now: ctx.now, limit: SCIM_TOKEN_LIMIT }))) {
    return (await actorChanged(ctx, session, membership))
      ?? render(ctx, session, membership, { error: `This organization has the most SCIM tokens allowed (${SCIM_TOKEN_LIMIT}). Revoke one first.`, status: 409 })
  }
  log('scim_token_created', { org: membership.org_id, by: session.user.id })
  return render(ctx, session, membership, null, token)
}

export async function revokeScimToken(ctx: Context, [orgId, tokenId]: string[]): Promise<Response> {
  const found = await ownerOf(ctx, orgId!)
  if (found instanceof Response) return found
  const { session, membership } = found
  if (!(await deleteScimToken(ctx.config.db, membership.org_id, tokenId!, session.user.id))) {
    return (await actorChanged(ctx, session, membership)) ?? notFoundPage(ctx)
  }
  log('scim_token_revoked', { org: membership.org_id, by: session.user.id })
  return backTo(ctx, 'sso', membership.org_id, 'token-revoked')
}

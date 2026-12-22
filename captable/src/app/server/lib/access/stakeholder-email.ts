import type { api } from '#shared'

// What a stakeholder's address is for, and whether it signs a member in as that stakeholder. One rule serves matching
// (resolve.ts), the stakeholder reads, the e-mail routes and the merge check:
// - an address signs in only when its purpose is 'sign_in' or 'both', of any kind (self, contact or representative);
// - an address in one of the company's e-mail domains signs in only as an individual's own (`self`) address, so a
//   colleague's work address on an investor's contact row never opens that investor's holdings;
// - a recovery address waits until its `usable_from` time.
// NULL purpose, on rows from before purposes existed, means 'both' on a `self` row and 'notices' on any other: such
// rows match exactly as they did.

export type EmailPurpose = api.StakeholderEmailPurpose
export type EmailKind = 'self' | 'contact' | 'representative'
export type StakeholderKind = 'individual' | 'institution'

/** A recovery address (added for a holder who lost their mailbox) signs in 24 hours after it is added. */
export const RECOVERY_DELAY_MS = 24 * 60 * 60 * 1000

export function effectivePurpose(row: { kind: EmailKind, purpose: EmailPurpose | null }): EmailPurpose {
  return row.purpose ?? (row.kind === 'self' ? 'both' : 'notices')
}

export function emailDomain(email: string): string {
  return email.slice(email.indexOf('@') + 1).toLowerCase()
}

export function isCompanyAddress(domains: readonly string[], email: string): boolean {
  return domains.includes(emailDomain(email))
}

/** Whether the address may sign a member in as the stakeholder, its recovery delay aside. */
export function canSignIn(
  domains: readonly string[],
  stakeholderKind: StakeholderKind,
  row: { email: string, kind: EmailKind, purpose: EmailPurpose | null },
): boolean {
  if (effectivePurpose(row) === 'notices') return false
  return !isCompanyAddress(domains, row.email) || (stakeholderKind === 'individual' && row.kind === 'self')
}

/**
 * Company or personal: an individual's own address, while the company has e-mail domains. An individual has at most one
 * live address of each type, as on the source app, and changes it rather than adding a second. Without domains there
 * are no types, and nothing limits how many addresses an individual has.
 */
export function emailType(
  domains: readonly string[],
  stakeholderKind: StakeholderKind,
  row: { email: string, kind: EmailKind },
): 'company' | 'personal' | null {
  if (domains.length === 0 || stakeholderKind !== 'individual' || row.kind !== 'self') return null
  return isCompanyAddress(domains, row.email) ? 'company' : 'personal'
}

/** Whether mail about the holder's equity goes to the address. */
export function receivesNotices(row: { kind: EmailKind, purpose: EmailPurpose | null }): boolean {
  return effectivePurpose(row) !== 'sign_in'
}

/**
 * The SQL form of canSignIn and the recovery delay, over a live stakeholder_emails row `se` of stakeholder `s` in
 * company `o`, for the time bound as `now`. The domains come from the company's settings.
 */
export function signInNowSql(now: string): string {
  return `COALESCE(se.purpose, CASE WHEN se.kind = 'self' THEN 'both' ELSE 'notices' END) IN ('sign_in', 'both')
    AND (se.usable_from IS NULL OR se.usable_from <= ${now})
    AND ((s.kind = 'individual' AND se.kind = 'self')
      OR lower(substr(se.email, instr(se.email, '@') + 1)) NOT IN (
        SELECT value FROM json_each(COALESCE(json_extract(o.settings, '$.access.companyEmailDomains'), '[]'))))`
}

/** The SQL form of receivesNotices, over a stakeholder_emails row `se`. */
export const RECEIVES_NOTICES_SQL = "(se.purpose IS NULL OR se.purpose IN ('notices', 'both'))"

import { engine, type api } from '#shared'

// When a matched holder sees their holdings (resolve.ts, the stakeholder reads, the dashboard):
// - `closed` never; an app admin's `open` always, except for outside counsel;
// - outside counsel only while they hold vested shares or vested options (ISO or NSO), whatever the window;
// - `auto`, while the company has the holder window on, while the holder has a security outstanding (an open exercise
//   or repurchase window counts) and until April 30 of the year after their last one ended, so they can still fetch
//   their tax documents. With the window off, `auto` is open, as before the window existed.
// The company's holder view switch (`settings.holderView.off`) turns everyone's off.

/** What counts as equity for outside counsel: shares, and ISO or NSO options (not RSUs, SARs or warrants). */
function countsForCounsel(security: engine.SecurityState): boolean {
  const { family, subtype } = security.identity
  return family === 'STOCK' || (family === 'EQUITY_COMPENSATION' && (subtype === 'OPTION_ISO' || subtype === 'OPTION_NSO'))
}

/** Vested shares or vested options as of the state's date: what keeps outside counsel's holder view open. */
export function hasVestedEquity(state: engine.LedgerState, stakeholderId: string): boolean {
  for (const security of state.securitiesByStakeholder.get(stakeholderId) ?? []) {
    if (!security.issued || security.retracted || !countsForCounsel(security)) continue
    if (engine.positionAt(state, security, state.asOf).vestedOutstanding.isPositive()) return true
  }
  return false
}

/**
 * The holder's window: `holding` while a security is outstanding, else the last day it stays open (April 30 of the year
 * after their last holding ended), or null when they never held one.
 */
export function holderWindow(state: engine.LedgerState, stakeholderId: string): { holding: true } | { holding: false, lastDay: string | null } {
  let lastEnded: string | null = null
  for (const security of state.securitiesByStakeholder.get(stakeholderId) ?? []) {
    if (!security.issued || security.retracted) continue
    if (security.outstanding.isPositive()) return { holding: true }
    const ended = security.closedBy?.date ?? security.lastActivity
    if (ended !== null && (lastEnded === null || ended > lastEnded)) lastEnded = ended
  }
  return { holding: false, lastDay: lastEnded === null ? null : `${Number(lastEnded.slice(0, 4)) + 1}-04-30` }
}

export function holderWindowOpen(state: engine.LedgerState, stakeholderId: string, today: string): boolean {
  const window = holderWindow(state, stakeholderId)
  return window.holding || (window.lastDay !== null && today <= window.lastDay)
}

export interface HolderAccessRow {
  id: string
  portal_access: 'auto' | 'open' | 'closed'
  outside_counsel: number
}

/** Whether the company's rules need the replay to decide this holder's access (a counsel's, or an `auto` one in a window). */
export function needsLedger(settings: Pick<api.OrgSettings, 'access'>, row: HolderAccessRow): boolean {
  return row.portal_access !== 'closed' && (row.outside_counsel === 1 || (row.portal_access === 'auto' && settings.access.holderWindow))
}

/**
 * The holder's access by the company's rules, from the replay as of the company's today; addresses aside (the caller
 * checks those). `state` may be null only when `needsLedger` is false.
 */
export function holderAccess(
  settings: Pick<api.OrgSettings, 'access' | 'holderView'>,
  row: HolderAccessRow,
  state: engine.LedgerState | null,
  today: string,
): 'open' | 'closed_by_admin' | 'counsel_nothing_vested' | 'outside_window' | 'holder_view_off' {
  if (row.portal_access === 'closed') return 'closed_by_admin'
  if (settings.holderView.off) return 'holder_view_off'
  if (row.outside_counsel === 1) return state !== null && hasVestedEquity(state, row.id) ? 'open' : 'counsel_nothing_vested'
  if (row.portal_access === 'open' || !settings.access.holderWindow) return 'open'
  return state !== null && holderWindowOpen(state, row.id, today) ? 'open' : 'outside_window'
}

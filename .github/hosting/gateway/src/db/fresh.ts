// What a fresh session is (DESIGN.md §5.1), for every statement that needs one: its holder proved a credential a
// stolen cookie doesn't give (a password, a two-step code, a link from their mailbox, or Confirm it's you) in the last
// ten minutes. No imports, so any query module can carry the condition.

/** How long a proof of a credential keeps a session fresh. */
export const FRESH_MS = 10 * 60 * 1000

/**
 * Session row `alias` is fresh at `now` (SQL, with `now` a parameter such as ?4): its holder proved a credential at most
 * ten minutes before, and not after it. Every write that needs a fresh sign-in carries it in its own statement.
 */
export function freshSql(alias: string, now: string): string {
  return `(${alias}.authenticated_at IS NOT NULL AND ${alias}.authenticated_at <= ${now} AND ${alias}.authenticated_at > ${now} - ${FRESH_MS})`
}

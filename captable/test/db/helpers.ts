import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/d1'
import { migrate } from 'drizzle-orm/d1/migrator'
import { type LocalD1, openLocalD1 } from '../../src/local-d1.ts'

/** The app's Drizzle Kit migrations (src/app/db/migrations). */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../src/app/db/migrations', import.meta.url))

/**
 * A fresh, empty app database for one test: in-memory SQLite behind the preview's D1 stand-in (src/local-d1.ts:
 * foreign keys enforced, SQL transactions refused, `batch()` atomic), with every migration applied by Drizzle's D1
 * migrator, the way src/platform.local.ts brings up the preview database, and D1's limit on compound SELECTs
 * (withD1Limits). Each call returns an independent database;
 * close it when the test is done. Creating the schema takes SQLite tens of milliseconds, so tests that don't interfere
 * can share one database per file (beforeAll).
 *
 *   const db = await openMigratedDatabase()
 *   await db.prepare('SELECT count(*) AS n FROM transaction_types').first('n') // 49
 *   db.close()
 */
export async function openMigratedDatabase(): Promise<LocalD1> {
  const database = await openLocalD1(':memory:')
  await migrate(drizzle(database), { migrationsFolder: MIGRATIONS_FOLDER })
  return withD1Limits(database)
}

/** D1's SQLite takes a compound SELECT of at most this many terms (`SELECT … UNION ALL SELECT …` is two). */
export const D1_COMPOUND_TERMS = 5
const COMPOUND = /^(UNION|INTERSECT|EXCEPT)(?![A-Za-z0-9_$])/i

/**
 * Refuses a compound SELECT of more terms than D1 takes, as D1 does: node:sqlite takes 500, and the preview's stand-in
 * (a platform file) doesn't count them. Each compound counts on its own, one in parentheses apart from the statement
 * around it; words in quotes and comments don't count.
 */
export function refuseLongCompound(sql: string): void {
  const operators = [0]
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index]!
    if (char === "'" || char === '"' || char === '`' || char === '[') {
      const end = sql.indexOf(char === '[' ? ']' : char, index + 1)
      index = end === -1 ? sql.length : end
    } else if (char === '-' && sql[index + 1] === '-') {
      const end = sql.indexOf('\n', index)
      index = end === -1 ? sql.length : end
    } else if (char === '/' && sql[index + 1] === '*') {
      const end = sql.indexOf('*/', index + 2)
      index = end === -1 ? sql.length : end + 1
    } else if (char === '(') {
      operators.push(0)
    } else if (char === ')') {
      if (operators.length > 1) operators.pop()
    } else if (/[A-Za-z]/.test(char) && !/[A-Za-z0-9_$]/.test(sql[index - 1] ?? ' ') && COMPOUND.test(sql.slice(index, index + 10))) {
      const count = ++operators[operators.length - 1]!
      if (count + 1 > D1_COMPOUND_TERMS) throw new Error('D1_ERROR: too many terms in compound SELECT: SQLITE_ERROR')
    }
  }
}

/** Values one D1 statement binds at most; node:sqlite takes 32,766. */
export const D1_BOUND_PARAMETERS = 100

/**
 * `database`, refusing what D1 refuses beyond the preview's stand-in: a compound SELECT over D1's limit, and a
 * statement that binds more values than D1 takes, when it runs (alone or in a batch).
 */
export function withD1Limits(database: LocalD1): LocalD1 {
  const prepare = database.prepare.bind(database)
  const checked = new Set<string>()
  database.prepare = (query: string) => {
    if (!checked.has(query)) {
      refuseLongCompound(query)
      checked.add(query)
    }
    return prepare(query)
  }
  const run = database.run.bind(database)
  database.run = (statement) => {
    if (statement.params.length > D1_BOUND_PARAMETERS) throw new Error('D1_ERROR: too many SQL variables: SQLITE_ERROR')
    return run(statement)
  }
  return database
}

/** Every migration's SQL, in the order drizzle-kit's journal applies them. */
export function readMigrations(): { tag: string; sql: string }[] {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS_FOLDER, 'meta/_journal.json'), 'utf8')) as {
    entries: { tag: string }[]
  }
  return journal.entries.map(({ tag }) => ({ tag, sql: readFileSync(join(MIGRATIONS_FOLDER, `${tag}.sql`), 'utf8') }))
}

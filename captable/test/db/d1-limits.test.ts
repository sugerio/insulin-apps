import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type LocalD1, openLocalD1 } from '../../src/local-d1.ts'
import { D1_BOUND_PARAMETERS, withD1Limits } from './helpers.ts'

// The test database refuses what D1 refuses beyond the preview's stand-in (test/db/helpers.ts), so a query only
// production would refuse fails in the tests first: D1's SQLite takes a compound SELECT of at most 5 terms, where
// node:sqlite takes 500, and a statement binds at most 100 values.

let db: LocalD1
beforeEach(async () => {
  db = withD1Limits(await openLocalD1(':memory:'))
})
afterEach(() => db.close())

const terms = (count: number, operator = 'UNION ALL') => Array.from({ length: count }, (_, index) => `SELECT ${index} AS n`).join(` ${operator} `)

describe('a compound SELECT on the test database', () => {
  it('takes 5 terms and refuses a sixth, whatever the operator', async () => {
    expect((await db.prepare(terms(5)).all()).results).toHaveLength(5)
    for (const operator of ['UNION ALL', 'UNION', 'INTERSECT', 'except']) {
      expect(() => db.prepare(terms(6, operator))).toThrow('D1_ERROR: too many terms in compound SELECT')
    }
  })

  it('counts each parenthesized compound apart from the statement around it, and no word in quotes', async () => {
    const group = `(${terms(3)})`
    const three = `SELECT 1 AS n WHERE 0 IN ${group} AND 1 IN ${group} AND 2 IN ${group}`
    expect((await db.prepare(three).all()).results).toEqual([{ n: 1 }])
    expect((await db.prepare(`SELECT n FROM (${terms(5)}) UNION ALL ${terms(4)}`).all()).results).toHaveLength(9)
    expect(() => db.prepare(`SELECT n FROM (${terms(6)})`)).toThrow('too many terms in compound SELECT')
    const quoted = `SELECT length('UNION UNION UNION UNION UNION') AS "union union" -- UNION UNION\n /* UNION */ UNION ALL ${terms(4)}`
    expect((await db.prepare(quoted).all()).results).toHaveLength(5)
  })
})

describe('bound values on the test database', () => {
  it('takes 100 in a statement and refuses 101 when it runs, alone or in a batch', async () => {
    const marks = (count: number) => `SELECT ${Array.from({ length: count }, () => '?').join(' + ')} AS n`
    const values = (count: number) => Array.from({ length: count }, () => 1)
    expect(await db.prepare(marks(D1_BOUND_PARAMETERS)).bind(...values(D1_BOUND_PARAMETERS)).first('n')).toBe(100)
    const over = db.prepare(marks(101)).bind(...values(101))
    await expect(over.all()).rejects.toThrow('D1_ERROR: too many SQL variables')
    await expect(db.batch([db.prepare('SELECT 1'), over])).rejects.toThrow('too many SQL variables')
  })
})

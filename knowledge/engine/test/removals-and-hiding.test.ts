// Removals for good and stricter hiding where they meet the rest: restore points made while another removal waits,
// a reset while a failed removal is put back, failures in place that aren't text left behind, rules made stricter
// while the first import learns, and a repair's re-learning under stricter rules.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CollectionEngine } from '../src/collection.ts'
import { SETTINGS } from '../src/settings.ts'
import { ORG, type TestEngine, ask, createCollection, doc, learn, log, makeEngine, outboxEvents, startImport } from './helpers.ts'

const STRICTER = (words: string[]) => ({ settings: { hiding: { emails: true, phones: true, cards: true, apiKeys: true, secrets: true, words } } })

async function settle(t: TestEngine, rounds = 10) {
  for (let i = 0; i < rounds; i++) {
    await t.drain('c1', { steps: 50 })
    t.advance(60_000)
  }
}

async function documentsLearned(t: TestEngine, n: number) {
  await createCollection(t)
  await learn(t, 'c1', 'imp-1', Array.from({ length: n }, (_, i) => doc(i + 1)))
  t.advance(11 * 60_000)
  await t.drain('c1')
  return (await t.api('GET', '/v1/collections/c1/documents')).body.documents as { documentId: string }[]
}

/** The remove job fails this many times without finding any text left behind (a lost container, say). */
function failRemoveJobs(t: TestEngine, times: number) {
  const box = t.container('c1') as any
  const serve = box.serve.bind(box)
  let left = times
  box.serve = async (request: Request) => {
    if (left > 0 && new URL(request.url).pathname === '/jobs' && request.method === 'POST') {
      const body = (await request.clone().json()) as { op: string }
      if (body.op === 'remove') {
        left -= 1
        return new Response('{"error":"broken"}', { status: 500 })
      }
    }
    return serve(request)
  }
}

test('F6 a removal that commits while another waits keeps the other document in its restore point, which is not restorable', async () => {
  const t = makeEngine()
  const [first, second] = await documentsLearned(t, 3)
  const one = (await t.api('DELETE', `/v1/collections/c1/documents/${first.documentId}`)).body
  const two = (await t.api('DELETE', `/v1/collections/c1/documents/${second.documentId}`)).body
  assert.ok(one.version < two.version)
  await settle(t)
  assert.deepEqual((await t.storage('c1').get<any>('meta')).removals, [], 'both committed')
  const between = await (t.object('c1') as any).store.getState(one.version)
  assert.ok(between.documents.some((d: any) => d.documentId === second.documentId), 'the first removal still holds the second document')
  const points = (await t.api('GET', '/v1/collections/c1/restore-points')).body.restorePoints
  const point = points.find((p: any) => p.version === one.version)
  assert.deepEqual([point.restorable, point.reason], [false, 'removed_for_good'])
  const back = await t.api('POST', `/v1/collections/c1/restore-points/${one.version}/go-back`)
  assert.deepEqual([back.status, back.body.error], [409, 'not_restorable'])
  const undo = await t.api('POST', '/v1/collections/c1/undo')
  assert.notEqual(undo.status, 200, 'undoing the second removal would bring its document back')
  const ids = (await t.api('GET', '/v1/collections/c1/documents')).body.documents.map((d: any) => d.documentId)
  assert.ok(!ids.includes(second.documentId))
})

test('F12 a reset while the capacity guard hears of a failed removal leaves the removal queued, and it still happens', async () => {
  const t = makeEngine()
  const [target] = await documentsLearned(t, 3)
  t.cloud.leftOverRemovals = SETTINGS.maxAttempts // its round in place fails, then it learns the others again
  await t.api('DELETE', `/v1/collections/c1/documents/${target.documentId}`)
  // The collection's object is reset while it tells the guard the removal's slot is free: what it wrote after that
  // is lost, as after a deploy.
  const entry = (t.collections as any).instances.get(`${ORG}:c1`)
  let saved: Map<string, unknown> | null = null
  const get = t.capacity.get.bind(t.capacity)
  ;(t.capacity as any).get = (id: any) => {
    const stub = get(id)
    return {
      fetch: async (input: RequestInfo, init?: RequestInit) => {
        const request = new Request(input, init)
        if (!saved && new URL(request.url).pathname === '/release') {
          const body = (await request.clone().json()) as { importId: string }
          if (body.importId.startsWith('rm-')) saved = new Map(entry.state.storage.data)
        }
        return stub.fetch(request)
      },
    }
  }
  for (let i = 0; i < 200 && !saved; i++) {
    await t.drain('c1', { steps: 1 })
    if (!saved) t.advance(1_000)
  }
  assert.ok(saved, 'the failed removal told the guard')
  ;(t.capacity as any).get = get
  entry.state.storage.data = saved
  entry.object = new CollectionEngine(entry.state, t.env)
  entry.state.storage.alarm = t.now()
  await settle(t)
  assert.deepEqual((await t.storage('c1').get<any>('meta')).removals, [], 'the removal committed')
  const ids = (await t.api('GET', '/v1/collections/c1/documents')).body.documents.map((d: any) => d.documentId)
  assert.ok(!ids.includes(target.documentId), 'its document is gone')
})

test('a reset just after a failed removal is put back still leaves its failure reported, once', async () => {
  const t = makeEngine()
  const [target] = await documentsLearned(t, 3)
  t.cloud.leftOverRemovals = SETTINGS.maxAttempts
  await t.api('DELETE', `/v1/collections/c1/documents/${target.documentId}`)
  // The object is reset right after the removal went back in the queue: what it wrote after that is lost.
  const entry = (t.collections as any).instances.get(`${ORG}:c1`)
  const store = entry.object.store
  const write = store.log.bind(store)
  let saved: Map<string, unknown> | null = null
  store.log = async (name: string, data: unknown) => {
    if (!saved && name === 'removal-rebuilds') {
      saved = new Map(entry.state.storage.data)
      throw new Error('reset') // nothing after this point runs
    }
    return write(name, data)
  }
  for (let i = 0; i < 200 && !saved; i++) {
    await t.drain('c1', { steps: 1 }).catch(() => undefined)
    if (!saved) t.advance(1_000)
  }
  assert.ok(saved, 'the removal went back in the queue')
  entry.state.storage.data = saved
  entry.object = new CollectionEngine(entry.state, t.env)
  entry.state.storage.alarm = t.now()
  await settle(t)
  assert.deepEqual((await t.storage('c1').get<any>('meta')).removals, [], 'the removal committed')
  const failed = (await outboxEvents(t)).filter((e) => e.type === 'import' && e.import.importId.startsWith('rm-') && e.import.state === 'failed')
  assert.equal(failed.length, 1, 'its failure is reported')
})

test('F5 a removal whose round in place fails with no text left behind tries in place again before learning everything again', async () => {
  const t = makeEngine()
  const [target] = await documentsLearned(t, 3)
  failRemoveJobs(t, SETTINGS.maxAttempts) // one round: a lost container, say
  await t.api('DELETE', `/v1/collections/c1/documents/${target.documentId}`)
  await startImport(t, 'c1', 'imp-2', [doc(4)])
  await settle(t, 15)
  assert.deepEqual((await t.storage('c1').get<any>('meta')).removals, [])
  assert.equal((await t.api('GET', '/v1/collections/c1/imports/imp-2')).body.state, 'committed')
  const entries = await log(t, 'c1')
  assert.equal(entries.filter((e: any) => e.event === 'import-try-failed').length, SETTINGS.maxAttempts)
  assert.ok(entries.some((e: any) => e.event === 'removal-retries-in-place' && e.round === 1))
  assert.ok(!entries.some((e: any) => e.event === 'removal-rebuilds'), 'nothing learned again for a blip')
  assert.equal(entries.filter((e: any) => e.event === 'committed' && e.kind === 'remove').length, 1)
})

test('F5 a removal whose rounds in place keep failing with no text left behind learns everything again after two more rounds', async () => {
  const t = makeEngine()
  const [target] = await documentsLearned(t, 3)
  failRemoveJobs(t, 1_000)
  await t.api('DELETE', `/v1/collections/c1/documents/${target.documentId}`)
  await startImport(t, 'c1', 'imp-2', [doc(4)])
  await settle(t, 30)
  assert.deepEqual((await t.storage('c1').get<any>('meta')).removals, [])
  assert.equal((await t.api('GET', '/v1/collections/c1/imports/imp-2')).body.state, 'committed')
  const entries = await log(t, 'c1')
  assert.equal(entries.filter((e: any) => e.event === 'import-try-failed').length, 3 * SETTINGS.maxAttempts, 'three rounds in place')
  assert.deepEqual(entries.filter((e: any) => e.event === 'removal-retries-in-place').map((e: any) => e.round), [1, 2])
  assert.deepEqual(entries.filter((e: any) => e.event === 'removal-rebuilds').map((e: any) => e.reason), ['failed in place again'])
})

test('F13 when every removal in place finds text left behind, whatever the data, each learns everything again once and the queue goes on', async () => {
  const t = makeEngine()
  const [first, second] = await documentsLearned(t, 4)
  t.cloud.leftOverAlways = true // not the removed document's own data: also what learning everything again made
  await t.api('DELETE', `/v1/collections/c1/documents/${first.documentId}`)
  await settle(t)
  t.advance(6 * 60_000)
  await t.api('DELETE', `/v1/collections/c1/documents/${second.documentId}`)
  await startImport(t, 'c1', 'imp-2', [doc(5)])
  await settle(t)
  assert.deepEqual((await t.storage('c1').get<any>('meta')).removals, [])
  assert.equal((await t.api('GET', '/v1/collections/c1/imports/imp-2')).body.state, 'committed', 'the import behind them goes on')
  const ids = (await t.api('GET', '/v1/collections/c1/documents')).body.documents.map((d: any) => d.documentId)
  assert.ok(!ids.includes(first.documentId) && !ids.includes(second.documentId))
  const entries = await log(t, 'c1')
  assert.equal(entries.filter((e: any) => e.event === 'import-try-failed').length, 2 * SETTINGS.maxAttempts, 'one round in place each')
  assert.equal(entries.filter((e: any) => e.event === 'removal-rebuilds').length, 2, 'each learns everything again once: bounded')
})

test('F11 a stricter rule set while the first import learns is applied to its files once it commits', async () => {
  const t = makeEngine()
  await createCollection(t)
  await startImport(t, 'c1', 'imp-1', [doc(1, 'The codename is Bluewater.'), doc(2)])
  for (let i = 0; i < 60 && !(await log(t, 'c1')).some((e: any) => e.event === 'job-started'); i++) await t.drain('c1', { steps: 1 })
  assert.equal((await t.api('GET', '/v1/collections/c1')).body.version, 0, 'nothing committed yet')
  await t.api('PUT', '/v1/collections/c1', STRICTER(['Bluewater']))
  await settle(t)
  assert.equal((await t.api('GET', '/v1/collections/c1/imports/imp-1')).body.state, 'committed')
  assert.deepEqual(t.files.keys('text/').filter((k) => t.files.text(k)!.includes('Bluewater')), [], 'the word is hidden in its saved text')
  assert.ok((await log(t, 'c1')).some((e: any) => e.event === 'reread-queued'), 'by a re-read after the import')
  const answer = await ask(t, 'c1', 'codename')
  assert.ok(!JSON.stringify(answer.body).includes('Bluewater'), 'and in what it answers from')
})

test('F11 a re-read queued while a first import learns that then keeps nothing finishes without starting a container', async () => {
  const t = makeEngine()
  await createCollection(t)
  t.cloud.failExtraction = { f1: 'This file has no text.' }
  await startImport(t, 'c1', 'imp-1', [doc(1)])
  for (let i = 0; i < 60 && !(await log(t, 'c1')).some((e: any) => e.event === 'job-started'); i++) await t.drain('c1', { steps: 1 })
  await t.api('PUT', '/v1/collections/c1', STRICTER(['Bluewater']))
  await settle(t)
  assert.equal((await t.api('GET', '/v1/collections/c1/imports/imp-1')).body.state, 'failed')
  const reread = (await log(t, 'c1')).find((e: any) => e.event === 'reread-queued')
  assert.ok(reread, 'queued while the import learned')
  assert.ok(!(await log(t, 'c1')).some((e: any) => e.event === 'job-started' && e.op === 'reread'), 'nothing to read again')
  assert.equal((await t.storage('c1').get<any>('meta')).queue.length, 0)
})

test("F10 a repair's re-learning under stricter rules moves the corrections' marks with their passages and asks to check them", async () => {
  const t = makeEngine()
  await createCollection(t)
  await learn(t, 'c1', 'imp-1', [doc(1), doc(2)])
  t.advance(6 * 60_000)
  const old = (await ask(t, 'c1', 'topic number 1 gateway port')).body.passages.find((p: any) => p.text.includes('8001'))
  await t.api('POST', '/v1/collections/c1/corrections', {
    importId: 'fix-1',
    note: { noteId: 'n1', title: 'Port', text: 'Topic number 1: the port is now 9001.', outdated: [{ documentId: old.documentId, textHash: old.textHash }] },
  })
  await t.drain('c1')
  t.advance(6 * 60_000)
  await learn(t, 'c1', 'imp-2', [doc(3)])
  t.advance(11 * 60_000)
  await t.drain('c1')
  for (const key of t.backups.keys()) await t.backups.delete(key)
  await t.api('POST', '/v1/collections/c1/__test/corrupt-manifest')
  await t.api('POST', '/v1/collections/c1/search', { query: 'topic' })
  // While the repair answers from an earlier version, the rules get stricter: the corrected passage loses a word.
  for (let i = 0; i < 40 && !(await log(t, 'c1')).some((entry: any) => entry.event === 'relearn-queued'); i++) await t.drain('c1', { steps: 1 })
  await t.api('PUT', '/v1/collections/c1', STRICTER(['gateway']))
  await settle(t)
  const checks = (await outboxEvents(t)).filter((e) => e.type === 'needs_check')
  assert.equal(checks.length, 1, 'one check for the one mark')
  assert.deepEqual([checks[0].noteId, checks[0].documentId, checks[0].previousTextHash], ['n1', old.documentId, old.textHash], 'its mark moved')
  assert.notEqual(checks[0].textHash, old.textHash)
  const passages = (await ask(t, 'c1', 'topic number 1 port')).body.passages
  assert.ok(!passages.some((p: any) => p.text.includes('8001')), 'the corrected passage is still left out of answers')
})

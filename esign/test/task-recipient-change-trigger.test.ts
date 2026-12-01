// The trigger that keeps a task's recipient email fixed (0001_triggers.sql), as migration 0008 narrows it: the email
// changes only on a task nobody has signed, in an envelope out for signature, and only right after the
// RECIPIENT_CHANGED audit event that names that exact change. Synthetic data, in-process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { MIGRATIONS_DIR, splitSql } from './helpers/platform.ts';

const MIGRATION = '0008_recipient_change.sql';

async function database() {
  const mf = new Miniflare({ modules: true, script: 'export default {fetch(){return new Response("ok")}}', d1Databases: ['DB'] });
  const db = await mf.getD1Database('DB');
  const apply = async (name: string) => { await db.batch(splitSql(await readFile(new URL(name, MIGRATIONS_DIR), 'utf8')).map(s => db.prepare(s))); };
  for (const name of (await readdir(MIGRATIONS_DIR)).filter(n => n.endsWith('.sql')).sort()) await apply(name);
  await db.exec(`INSERT INTO templates (id,tenant_id,object_key,roles_json,created_at,fields_json) VALUES ('template','tenant','source','["partner","isv"]',1,'[]'); INSERT INTO envelopes (id,tenant_id,template_id,status,created_at,request_sha256) VALUES ('env','tenant','template','IN_PROGRESS',1,'hash'); INSERT INTO tasks (id,envelope_id,role,recipient_name,recipient_email,routing_order,status) VALUES ('a','env','partner','Ana','ana@example.test',1,'ACTIVE'); INSERT INTO tasks (id,envelope_id,role,recipient_name,recipient_email,routing_order,status) VALUES ('b','env','isv','Bob','bob@example.test',2,'PENDING');`);
  const changed = (taskId: string, from: string, to: string) => db.prepare("INSERT INTO audit_events (envelope_id,task_id,type,occurred_at,detail_json) VALUES ('env',?,'RECIPIENT_CHANGED',2,?)")
    .bind(taskId, JSON.stringify({ from: { name: 'Old', email: from }, to: { name: 'New', email: to } }));
  const email = async (taskId: string) => (await db.prepare('SELECT recipient_email FROM tasks WHERE id=?').bind(taskId).first<{ recipient_email: string }>())!.recipient_email;
  return { mf, db, apply, changed, email };
}

test('migration 0008 keeps the trigger as one statement and is safe to run again', async () => {
  const sql = await readFile(new URL(MIGRATION, MIGRATIONS_DIR), 'utf8');
  const statements = splitSql(sql).filter(s => s.includes('CREATE TRIGGER'));
  assert.equal(statements.length, 1);
  assert.match(statements[0]!, /^CREATE TRIGGER IF NOT EXISTS immutable_task_recipient_email[\s\S]*END;$/);
  const h = await database();
  try {
    await h.apply(MIGRATION);
    await assert.rejects(() => h.db.prepare("UPDATE tasks SET recipient_email='lee@example.test' WHERE id='a'").run(), 'run twice, the trigger is still there');
  } finally { await h.mf.dispose(); }
});

test('an email change without its audit event is refused, as before', async () => {
  const h = await database();
  try {
    await assert.rejects(() => h.db.prepare("UPDATE tasks SET recipient_email='lee@example.test' WHERE id='a'").run());
    await assert.rejects(() => h.db.prepare("UPDATE tasks SET recipient_email='ANA@example.test' WHERE id='a'").run(), 'byte exact');
    assert.equal(await h.email('a'), 'ana@example.test');
  } finally { await h.mf.dispose(); }
});

test('the email changes in the batch that records the change, to exactly the address it names', async () => {
  const h = await database();
  try {
    await assert.rejects(() => h.db.batch([h.changed('a', 'ana@example.test', 'lee@example.test'), h.db.prepare("UPDATE tasks SET recipient_email='kim@example.test' WHERE id='a'")]), 'another address than the event names');
    await assert.rejects(() => h.db.batch([h.changed('a', 'someone@example.test', 'lee@example.test'), h.db.prepare("UPDATE tasks SET recipient_email='lee@example.test' WHERE id='a'")]), 'an event from another address');
    await assert.rejects(() => h.db.batch([h.changed('b', 'ana@example.test', 'lee@example.test'), h.db.prepare("UPDATE tasks SET recipient_email='lee@example.test' WHERE id='a'")]), 'another task\'s event');
    assert.equal(await h.email('a'), 'ana@example.test', 'a refused batch writes nothing, its event included');
    await h.db.batch([h.changed('a', 'ana@example.test', 'lee@example.test'), h.db.prepare("UPDATE tasks SET recipient_email='lee@example.test' WHERE id='a'")]);
    assert.equal(await h.email('a'), 'lee@example.test');
    await assert.rejects(() => h.db.prepare("UPDATE tasks SET recipient_email='ana@example.test' WHERE id='a'").run(), 'one event allows one change: no change back without another');
    await assert.rejects(() => h.db.prepare("UPDATE tasks SET recipient_email='kim@example.test' WHERE id='a'").run());
    await h.db.batch([h.changed('b', 'bob@example.test', 'kim@example.test'), h.db.prepare("UPDATE tasks SET recipient_email='kim@example.test' WHERE id='b'")]);
    assert.equal(await h.email('b'), 'kim@example.test', 'a task whose turn has not come');
  } finally { await h.mf.dispose(); }
});

test('a signed task, or one in an envelope no longer out for signature, keeps its email even with the event', async () => {
  const h = await database();
  try {
    await h.db.prepare("UPDATE tasks SET status='SIGNED' WHERE id='a'").run();
    await assert.rejects(() => h.db.batch([h.changed('a', 'ana@example.test', 'lee@example.test'), h.db.prepare("UPDATE tasks SET recipient_email='lee@example.test' WHERE id='a'")]));
    for (const status of ['VOIDED', 'DECLINED', 'EXPIRED', 'FINALIZING', 'COMPLETED']) {
      await h.db.prepare('UPDATE envelopes SET status=? WHERE id=?').bind(status, 'env').run();
      await assert.rejects(() => h.db.batch([h.changed('b', 'bob@example.test', 'lee@example.test'), h.db.prepare("UPDATE tasks SET recipient_email='lee@example.test' WHERE id='b'")]), status);
    }
    assert.equal(await h.email('a'), 'ana@example.test');
    assert.equal(await h.email('b'), 'bob@example.test');
  } finally { await h.mf.dispose(); }
});

test('only the task\'s latest event allows a change, and a signature, even before the task is marked signed, forbids it', async () => {
  const h = await database();
  try {
    await h.db.batch([h.changed('a', 'ana@example.test', 'lee@example.test'), h.db.prepare("UPDATE tasks SET recipient_email='lee@example.test' WHERE id='a'")]);
    await h.db.batch([h.changed('a', 'lee@example.test', 'ana@example.test'), h.db.prepare("UPDATE tasks SET recipient_email='ana@example.test' WHERE id='a'")]);
    await assert.rejects(() => h.db.prepare("UPDATE tasks SET recipient_email='lee@example.test' WHERE id='a'").run(), 'an older event is not replayed');
    await h.changed('a', 'ana@example.test', 'kim@example.test').run();
    await h.db.prepare("INSERT INTO audit_events (envelope_id,task_id,type,occurred_at) VALUES ('env','a','PAGES_VIEWED',3)").run();
    await assert.rejects(() => h.db.prepare("UPDATE tasks SET recipient_email='kim@example.test' WHERE id='a'").run(), 'another event of the task came after it');
    // A signature row exists while the task is still ACTIVE: the commit marks it SIGNED only after inserting it.
    await h.db.prepare("INSERT INTO signatures (id,envelope_id,task_id,sequence,status,input_artifact_id,input_sha256,previous_hash,event_hash,facts_json,render_json) VALUES ('s','env','b',1,'PENDING','d0','x',NULL,'h','{}','{}')").run();
    await assert.rejects(() => h.db.batch([h.changed('b', 'bob@example.test', 'lee@example.test'), h.db.prepare("UPDATE tasks SET recipient_email='lee@example.test' WHERE id='b'")]));
    assert.deepEqual([await h.email('a'), await h.email('b')], ['ana@example.test', 'bob@example.test']);
  } finally { await h.mf.dispose(); }
});

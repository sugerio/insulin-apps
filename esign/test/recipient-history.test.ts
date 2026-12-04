// Who each audit event of a task was about, across changes of its recipient (src/app/lib/recipient-history.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventRecipients, RECIPIENT_CHANGED } from '../src/app/lib/recipient-history.ts';

const A = { name: 'Ana', email: 'ana@example.test' }, B = { name: 'Lee', email: 'lee@example.test' }, C = { name: 'Kim', email: 'kim@example.test' };
const event = (taskId: string | null, type = 'SIGNING_SESSION_OPENED') => ({ taskId, type });
const change = (from: unknown, to: unknown, taskId = 't') => ({ taskId, type: RECIPIENT_CHANGED, detail: { from, to } });

test('each event is the recipient\'s of its time, the change itself the replaced one\'s', () => {
  const people = eventRecipients([event('t'), change(A, B), event('t'), change(B, C), event('t')], new Map([['t', C]]));
  assert.deepEqual(people, [{ ...A, tenure: 0 }, { ...A, tenure: 0 }, { ...B, tenure: 1 }, { ...B, tenure: 1 }, { ...C, tenure: 2 }]);
});

test('without a change, everyone is the task\'s current recipient', () => {
  assert.deepEqual(eventRecipients([event('t'), event('t', 'SIGNED')], new Map([['t', A]])), [{ ...A, tenure: 0 }, { ...A, tenure: 0 }]);
});

test('an event of no task, or of a task not given, names nobody; a change without a readable `from` keeps the later name', () => {
  assert.deepEqual([...eventRecipients([event(null), event('u')], new Map([['t', A]]))], [undefined, undefined]);
  const people = eventRecipients([event('t'), change('not a person', B), event('t')], new Map([['t', B]]));
  assert.deepEqual(people.map(p => p?.tenure), [0, 0, 1], 'it still counts as a change');
  assert.equal(people[0]?.email, B.email);
});

/**
 * Who each audit event of a task was about. A task's recipient can be changed before they sign (RECIPIENT_CHANGED,
 * whose detail names `from` and `to`), and the task row keeps only the current one, so the events are replayed: every
 * event of a task up to and including a change is the replaced recipient's, every one after it the next recipient's.
 * Shared by the audit API, the delivery PDF and the certificate page; without a change it names everyone as the task
 * row does.
 */
export const RECIPIENT_CHANGED = 'RECIPIENT_CHANGED';

export type Person = { name: string; email: string };
/** Who an event was about, and `tenure`: how many changes of that task's recipient came before them (0 for the first). */
export type EventRecipient = Person & { tenure: number };

type Event = { taskId: string | null; type: string; detail?: Record<string, unknown> | null };

/** The person a change's `from` or `to` names, or null when it names none. */
export function changedPerson(value: unknown): Person | null {
  if (!value || typeof value !== 'object') return null;
  const { name, email } = value as { name?: unknown; email?: unknown };
  return typeof name === 'string' && typeof email === 'string' ? { name, email } : null;
}

/**
 * For each event (in order), who its task's recipient was then; undefined for an event of no task, or of a task not in
 * `current`, which is each task's recipient now.
 */
export function eventRecipients(events: readonly Event[], current: ReadonlyMap<string, Person>): (EventRecipient | undefined)[] {
  const changes = new Map<string, number>();
  for (const event of events) if (event.taskId && event.type === RECIPIENT_CHANGED) changes.set(event.taskId, (changes.get(event.taskId) ?? 0) + 1);
  const who = new Map(current), result: (EventRecipient | undefined)[] = new Array(events.length);
  for (let i = events.length - 1; i >= 0; i--) {
    const { taskId, type, detail } = events[i]!;
    if (!taskId) continue;
    if (type === RECIPIENT_CHANGED) {
      changes.set(taskId, changes.get(taskId)! - 1);
      const from = changedPerson(detail?.from);
      if (from) who.set(taskId, from);
    }
    const person = who.get(taskId);
    if (person) result[i] = { ...person, tenure: changes.get(taskId) ?? 0 };
  }
  return result;
}

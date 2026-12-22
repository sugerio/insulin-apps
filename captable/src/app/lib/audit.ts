import { api } from "#shared";

// How an audit event reads on screen: a sentence, the field-level changes, and who acted
// ("System", "Imported", or the person). The contract's AuditEvent carries the action, the target
// and a free-form `details` record; the sentence comes from `details.summary` when the server writes one, and from
// the action's name otherwise.

/** A changed field; `old` and `new` are null when the event names the field but keeps no values. */
export interface AuditChange {
  field: string;
  old: string | null;
  new: string | null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function humanize(action: string): string {
  const label = api.auditActionLabel(action);
  if (label) return label;
  const [area = "", verb = ""] = action.split(".");
  const words = (verb || area).replace(/[-_]/g, " ");
  const sentence = words.charAt(0).toUpperCase() + words.slice(1);
  return verb && area && area !== "command" ? `${sentence} (${area.replace(/_/g, " ")})` : sentence;
}

export function auditDescription(event: api.AuditEvent): string {
  return text(event.details?.summary) ?? text(event.details?.description) ?? humanize(event.action);
}

function show(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** "taxStatus" reads "Tax status"; "settings.display" reads "Settings display". */
function fieldLabel(key: string): string {
  const words = key.replace(/\./g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function isFromTo(value: unknown): value is { from: unknown; to: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value) && "from" in value && "to" in value;
}

/**
 * The field-level changes, from the shapes the server writes and the shapes imported history carries: `changes` as
 * `[{field, old, new}]`; `fields` as `{field: {from, to}}` (personal fields only as "set" or null), or as the names of
 * the changed fields alone; and settings recorded as `{from, to}` beside the summary, which count only when they moved.
 */
export function auditChanges(event: api.AuditEvent): AuditChange[] {
  const details = event.details ?? {};
  if (Array.isArray(details.changes)) {
    return details.changes.flatMap((change: unknown) => {
      if (!change || typeof change !== "object") return [];
      const item = change as Record<string, unknown>;
      const field = text(item.field);
      return field ? [{ field, old: show(item.old), new: show(item.new) }] : [];
    });
  }
  const fields = details.fields;
  if (Array.isArray(fields)) {
    return fields.flatMap((field: unknown) => (text(field) ? [{ field: fieldLabel(field as string), old: null, new: null }] : []));
  }
  const edited = typeof fields === "object" && fields !== null
    ? Object.entries(fields).filter((entry): entry is [string, { from: unknown; to: unknown }] => isFromTo(entry[1]))
    : [];
  const settings = Object.entries(details)
    .filter((entry): entry is [string, { from: unknown; to: unknown }] => isFromTo(entry[1]) && JSON.stringify(entry[1].from) !== JSON.stringify(entry[1].to));
  return [...edited, ...settings].map(([field, { from, to }]) => {
    // A personal field keeps only whether it is set ("set" or null): one that changed from one value to another names
    // the field alone.
    if (from === "set" && to === "set") return { field: fieldLabel(field), old: null, new: null };
    return { field: fieldLabel(field), old: shown(from), new: shown(to) };
  });
}

function shown(value: unknown): string {
  return value === "set" ? "Set" : show(value);
}

export const ACTOR_KIND_LABELS: Record<api.AuditEvent["actor"]["kind"], string> = {
  user: "Person",
  system: "System",
  import: "Imported",
  anonymous: "Unknown",
};

function auditImportSource(event: api.AuditEvent): api.ImportSource | null {
  const declared = event.details?.source;
  if (declared === "pulley" || declared === "template") return declared;
  const description = `${text(event.details?.summary) ?? ""} ${text(event.details?.description) ?? ""}`;
  if (/\bPulley\b/i.test(description)) return "pulley";
  if (/\bspreadsheet\b/i.test(description)) return "template";
  return null;
}

/** The actor's display label; `mask` hides a personal address from those who may not see personal data. */
export function auditActor(event: api.AuditEvent, mask: (email: string) => string): string {
  if (event.actor.kind === "system") return "System";
  if (event.actor.kind === "import") return api.importSourceLabel(auditImportSource(event));
  if (event.actor.kind === "anonymous") return "Unknown";
  return event.actor.email ? mask(event.actor.email) : "Console user";
}

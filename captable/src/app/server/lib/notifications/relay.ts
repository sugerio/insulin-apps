// The platform's mail relay (`POST <SUGER_MAIL_URL>`, DESIGN.md §8.2 of the hosting platform): one message per request,
// with the app's token and the Insulin organization the mail is for, over the gateway's service binding. The relay sends
// it from Cap Table's own address (`insulin.mailSender`), named "<organization> via Cap Table", and answers 202 once it
// has sent it. Without the address and the token (the local preview, most tests) nothing is sent.

export interface MailEnv {
  SUGER_MAIL_URL?: string;
  SUGER_APP_TOKEN?: string;
  /** The fetch the relay is called with: the gateway's service binding when the deploy gave the app one. */
  MAIL_FETCH?: typeof fetch;
}

export interface RelayMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo: string | null;
}

/** What the relay did with a message. */
export type RelayOutcome =
  | { kind: "sent" }
  /** 429: the relay refused for now; `retryAfterMs` from its Retry-After. Never counts as an attempt. */
  | { kind: "rate_limited"; retryAfterMs: number }
  /** Refused or failed: a permanent refusal is never tried again; a transient one backs off. */
  | { kind: "failed"; permanent: boolean; label: string }
  /** No answer: the relay may have sent it, so it isn't tried again automatically. */
  | { kind: "unknown"; label: string };

const TIMEOUT_MS = 30_000;

/** The relay's address and the app's token, when both are set and the address is https (http only on loopback). */
export function relayConfig(env: MailEnv): { url: string; token: string } | null {
  const url = env.SUGER_MAIL_URL?.trim() ?? "", token = env.SUGER_APP_TOKEN?.trim() ?? "";
  if (!url || !token) return null;
  try {
    const parsed = new URL(url);
    const loopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname.endsWith(".localhost");
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) return null;
  } catch {
    return null;
  }
  return { url, token };
}

/**
 * The app's address for a path, for links in mail: the platform's host with the app's name in front
 * (captable.<domain> beside the relay's <domain>), read from the relay's address, so no host is written here.
 */
export function appLink(env: MailEnv, path: string): string | null {
  const config = relayConfig(env);
  if (!config) return null;
  const relay = new URL(config.url);
  return `${relay.protocol}//captable.${relay.host}${path}`;
}

function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get("Retry-After"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 86_400) * 1000 : 60_000;
}

/** Sends one message for the Insulin organization `consoleOrganizationId`. Never throws. */
export async function sendThroughRelay(env: MailEnv, consoleOrganizationId: string, message: RelayMessage): Promise<RelayOutcome> {
  const config = relayConfig(env);
  if (!config) return { kind: "failed", permanent: false, label: "transient:not_configured" };
  const send = env.MAIL_FETCH ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await send(config.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.token}`,
        "content-type": "application/json",
        "x-suger-organization-id": consoleOrganizationId,
      },
      body: JSON.stringify({
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      }),
      signal: controller.signal,
    });
  } catch (error) {
    return { kind: "unknown", label: `unknown:${(error as Error)?.name ?? "Error"}`.slice(0, 100) };
  } finally {
    clearTimeout(timer);
  }
  await response.body?.cancel().catch(() => undefined);
  if (response.status === 202) return { kind: "sent" };
  if (response.status === 429) return { kind: "rate_limited", retryAfterMs: retryAfterMs(response) };
  // A malformed message, or an organization the platform no longer has, won't go better next time. Anything else (a
  // suspended organization, a relay that isn't set up yet, a failed send) may.
  const permanent = response.status === 400 || response.status === 404;
  return { kind: "failed", permanent, label: `${permanent ? "permanent" : "transient"}:http_${response.status}` };
}

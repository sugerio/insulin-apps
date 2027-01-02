import Anthropic from "@anthropic-ai/sdk";
import { readAppEnv } from "#platform";
import type { Caller } from "./identity.ts";
import { claudeReader, unavailableReader, type SlipReader } from "./reader.ts";

// Where AI reading comes from. Taxi is a personal app, which no organization's stored credentials reach, so on Insulin
// Apps it is the app's own secret TAXI_ANTHROPIC_API_KEY (package.json `insulin.secrets`), which the deploy copies from
// the platform's settings. In the local dev server only, ANTHROPIC_API_KEY from the environment is used when it is set.
// Without either, each file says AI reading isn't set up, and the slips are entered by hand.

export const SECRET_NAME = "TAXI_ANTHROPIC_API_KEY";

/** Files AI reads for one profile in a day: everyone shares the app's key, so one profile can't use it up. */
export const AI_READS_PER_DAY = 100;
/**
 * Of those, the most that AI agents and API clients may ask for together (uploads and reading again over `mcp` and
 * `api`), whoever's they are, so software can't use up a profile's day before the people who prepare it in the browser.
 */
export const AI_AGENT_READS_PER_DAY = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

function apiKey(): string | undefined {
  const localKey = import.meta.env.DEV && typeof process !== "undefined" ? process.env.ANTHROPIC_API_KEY : undefined;
  return localKey?.trim() || readAppEnv(SECRET_NAME)?.trim() || undefined;
}

export function platformReader(caller: Caller, db: D1Database, now: number): SlipReader {
  const key = apiKey();
  if (!key) return unavailableReader("Files can't be read by AI here yet: Insulin Apps hasn't set it up. Enter the slip's boxes by hand.");
  return capReads(claudeReader(new Anthropic({ apiKey: key, maxRetries: 1, timeout: 120_000 })), caller, db, now);
}

/**
 * `reader`, limited to `limit` files a day for the caller's open profile, of which AI agents and API clients may ask for
 * `agentLimit`. Each read claims a row in `ai_reads` first, with how it was asked for, in one statement that counts the
 * profile's last day and inserts only under both caps, so reads that arrive together can't pass either. A claim stands
 * whatever becomes of the file (replaced, not saved, deleted, failed): the model was called.
 */
export function capReads(reader: SlipReader, caller: Caller, db: D1Database, now: number, limit = AI_READS_PER_DAY, agentLimit = AI_AGENT_READS_PER_DAY): SlipReader {
  return {
    async read(file, context) {
      const since = now - DAY_MS;
      const [, claimed] = await db.batch([
        db.prepare("DELETE FROM ai_reads WHERE org_id = ? AND read_at <= ?").bind(caller.owner, since),
        db
          .prepare(
            `INSERT INTO ai_reads (id, org_id, read_at, access_via)
             SELECT ?1, ?2, ?3, ?6
             WHERE (SELECT COUNT(*) FROM ai_reads WHERE org_id = ?2 AND read_at > ?4) < ?5
               AND (?6 = 'browser' OR (SELECT COUNT(*) FROM ai_reads WHERE org_id = ?2 AND read_at > ?4 AND access_via <> 'browser') < ?7)
             RETURNING id`,
          )
          .bind(crypto.randomUUID(), caller.owner, now, since, limit, caller.accessVia, agentLimit),
      ]);
      if (claimed?.results.length) return reader.read(file, context);
      const day = await db.prepare("SELECT COUNT(*) AS n FROM ai_reads WHERE org_id = ? AND read_at > ?").bind(caller.owner, since).first<{ n: number }>();
      if (caller.accessVia !== "browser" && (day?.n ?? 0) < limit) {
        return {
          kind: "not_available",
          message: `AI agents and API clients have had AI read ${agentLimit} files for this profile today, as many as they may in a day. Try again tomorrow, upload it in Taxi in the browser, or enter the slip's boxes by hand.`,
        };
      }
      return { kind: "not_available", message: `AI has read ${limit} files for this profile today, as many as it reads in a day. Try again tomorrow, or enter the slip's boxes by hand.` };
    },
  };
}

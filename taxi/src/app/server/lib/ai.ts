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
const DAY_MS = 24 * 60 * 60 * 1000;

function apiKey(): string | undefined {
  const localKey = import.meta.env.DEV && typeof process !== "undefined" ? process.env.ANTHROPIC_API_KEY : undefined;
  return localKey?.trim() || readAppEnv(SECRET_NAME)?.trim() || undefined;
}

export function platformReader(caller: Caller, db: D1Database, now: number): SlipReader {
  const key = apiKey();
  if (!key) return unavailableReader("Files can't be read by AI here yet: Insulin Apps hasn't set it up. Enter the slip's boxes by hand.");
  const reader = claudeReader(new Anthropic({ apiKey: key, maxRetries: 1, timeout: 120_000 }));
  return {
    async read(file, context) {
      // Files read by a model for this profile in the last day: once at the cap, the next one waits.
      const read = await db
        .prepare("SELECT COUNT(*) AS n FROM documents WHERE org_id = ? AND model_id IS NOT NULL AND created_at > ?")
        .bind(caller.owner, now - DAY_MS)
        .first<{ n: number }>();
      if ((read?.n ?? 0) >= AI_READS_PER_DAY) {
        return { kind: "not_available", message: `AI has read ${AI_READS_PER_DAY} files for this profile today, as many as it reads in a day. Try again tomorrow, or enter the slip's boxes by hand.` };
      }
      return reader.read(file, context);
    },
  };
}

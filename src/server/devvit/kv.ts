/**
 * Redis client adapter for LegoIdBot.
 *
 * Devvit's default `redis` is isolated per subreddit installation. LegoIdBot
 * uses `redis.global` so all installed subreddits share one Brickset inventory
 * and coordinate the once-daily Brickset sync without duplicating API calls.
 */

import { redis } from '@devvit/web/server';

import { errorMessage } from '../core/util';
import type { KV } from '../db/kv';

export const USE_GLOBAL_REDIS = true;

export function createKV(): KV {
  // Typed assignment so any breaking SDK signature change fails `npm run check`.
  const client: KV = USE_GLOBAL_REDIS ? redis.global : redis;
  return client;
}

/** Error message with a helpful hint when global Redis is not yet enabled for the app. */
export function describeError(error: unknown): string {
  const message = errorMessage(error);
  if (USE_GLOBAL_REDIS && /FAILED_PRECONDITION|global/i.test(message)) {
    return `${message} (Global Redis may not be enabled for this app yet. Ask Reddit to enable it, or set USE_GLOBAL_REDIS = false in src/server/devvit/kv.ts for single-subreddit testing.)`;
  }
  return message;
}

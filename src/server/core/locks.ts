/**
 * Best-effort distributed locks and deduplication markers on top of Redis `SET NX`.
 *
 * Reads the key back after `set(..., { nx: true })` so ownership verification works
 * regardless of what value the underlying Redis client returns when NX skips a write.
 */

import { keys } from '../db/keys';
import type { KV } from '../db/kv';
import { sleep } from './util';

export async function acquireLock(kv: KV, name: string, ttlMs: number, nowMs: number): Promise<string | undefined> {
  const key = keys.lock(name);
  const token = `${nowMs}:${Math.random().toString(36).slice(2)}`;
  await kv.set(key, token, { nx: true, expiration: new Date(nowMs + ttlMs) });
  return (await kv.get(key)) === token ? token : undefined;
}

export async function releaseLock(kv: KV, name: string, token: string): Promise<void> {
  const key = keys.lock(name);
  if ((await kv.get(key)) === token) {
    await kv.del(key);
  }
}

/**
 * Sets `key` only if it does not already exist, returning true if this call created it.
 * Used to ensure a post or comment is never replied to twice on duplicate trigger delivery.
 */
export async function setOnce(kv: KV, key: string, nowMs: number, ttlSeconds?: number): Promise<boolean> {
  const token = `${nowMs}:${Math.random().toString(36).slice(2)}`;
  await kv.set(key, token, {
    nx: true,
    ...(ttlSeconds ? { expiration: new Date(nowMs + ttlSeconds * 1000) } : {}),
  });
  return (await kv.get(key)) === token;
}

export const LOCKED = Symbol('locked');

const LOCK_RETRY_INTERVAL_MS = 250;

/** Runs `fn` while holding the named lock, returning `LOCKED` if another worker holds it. */
export async function withLock<T>(
  kv: KV,
  name: string,
  options: { ttlMs: number; waitMs?: number; now: () => number },
  fn: () => Promise<T>,
): Promise<T | typeof LOCKED> {
  const attempts = 1 + Math.ceil((options.waitMs ?? 0) / LOCK_RETRY_INTERVAL_MS);
  let token: string | undefined;
  for (let attempt = 0; attempt < attempts && !token; attempt++) {
    if (attempt > 0) {
      await sleep(LOCK_RETRY_INTERVAL_MS);
    }
    token = await acquireLock(kv, name, options.ttlMs, options.now());
  }
  if (!token) {
    return LOCKED;
  }
  try {
    return await fn();
  } finally {
    await releaseLock(kv, name, token);
  }
}

/**
 * The subset of the Devvit Redis client that LegoIdBot uses.
 *
 * In production this is backed by Devvit's `redis.global` client (see
 * src/server/devvit/kv.ts), so every installed subreddit shares one Brickset
 * inventory. Unit tests supply an in-memory fake implementing this interface.
 */

export interface KVSetOptions {
  /** Only set the key if it does not already exist. */
  nx?: boolean;
  /** Absolute expiration time. */
  expiration?: Date;
}

export interface KV {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string, options?: KVSetOptions): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;

  hGet(key: string, field: string): Promise<string | undefined>;
  hMGet(key: string, fields: string[]): Promise<Array<string | null | undefined>>;
  hSet(key: string, fieldValues: Record<string, string>): Promise<number>;
  hLen(key: string): Promise<number>;
}

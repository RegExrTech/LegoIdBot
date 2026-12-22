/**
 * Global Redis key schema for LegoIdBot.
 *
 * Every installation shares one keyspace through `redis.global`:
 *   - `legoidbot:v1:sets`          Hash mapping "<number>-<variant>" -> JSON { name, ownedBy }
 *   - `legoidbot:v1:sync`          JSON SyncState for coordinating the once-daily Brickset archive
 *   - `legoidbot:v1:lock:<name>`   Short-lived distributed lock (SET NX EX)
 *   - `legoidbot:v1:replied:<id>`  Expiring deduplication marker for a replied post/comment fullname
 */

const PREFIX = 'legoidbot:v1';

export const keys = {
  /** Hash of all archived Brickset sets: field "<number>-<variant>" -> JSON SetEntry. */
  sets: (): string => `${PREFIX}:sets`,

  /** JSON-encoded SyncState coordinating the shared daily Brickset archive across installations. */
  syncState: (): string => `${PREFIX}:sync`,

  /** Distributed lock key for mutual exclusion (e.g., Brickset sync). */
  lock: (name: string): string => `${PREFIX}:lock:${name}`,

  /** Deduplication marker for a Reddit post (`t3_...`) or comment (`t1_...`) already replied to. */
  replied: (thingId: string): string => `${PREFIX}:replied:${thingId.toLowerCase()}`,
} as const;

/** Formats the Redis hash field key for a LEGO set number and variant. */
export function setField(number: string | number, variant: number): string {
  return `${String(number).trim()}-${variant}`;
}

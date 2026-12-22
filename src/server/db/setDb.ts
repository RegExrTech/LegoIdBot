/**
 * Shared Brickset inventory and sync metadata stored in Global Redis.
 *
 * Storing sets in a single Redis Hash keyed by "<number>-<variant>" makes both
 * access patterns O(1) per item in a single round trip:
 *   - Archiving a 500-set Brickset page is one `hSet` (~30 KB, far below Devvit's
 *     5 MB single-request limit) with no read-modify-write merging.
 *   - Looking up all candidate set numbers in a post or comment is one `hMGet`.
 */

import type { BricksetSet, SetEntry, SyncState } from '../core/types';
import { keys, setField } from './keys';
import type { KV } from './kv';

/** Serializes a set entry for Redis storage. */
function encodeEntry(entry: SetEntry): string {
  return JSON.stringify(entry);
}

/** Parses a stored set entry, returning undefined for corrupt/missing values. */
function decodeEntry(raw: string | null | undefined): SetEntry | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SetEntry>;
    if (typeof parsed.name !== 'string' || !parsed.name) {
      return undefined;
    }
    const ownedBy =
      typeof parsed.ownedBy === 'number' && Number.isFinite(parsed.ownedBy) ? parsed.ownedBy : undefined;
    return ownedBy === undefined ? { name: parsed.name } : { name: parsed.name, ownedBy };
  } catch {
    return undefined;
  }
}

export class SetDb {
  constructor(private readonly kv: KV) {}

  /**
   * Upserts a batch of Brickset sets into the shared inventory hash.
   * Existing entries not present in this batch are preserved (matching `brickset_archiver.py`).
   */
  async upsertSets(sets: readonly BricksetSet[]): Promise<number> {
    const fieldValues: Record<string, string> = {};
    let count = 0;
    for (const s of sets) {
      const number = s.number.trim();
      const name = s.name.trim();
      if (!number || !name) {
        continue;
      }
      fieldValues[setField(number, s.variant)] = encodeEntry({ name, ownedBy: s.ownedBy });
      count++;
    }
    if (count === 0) {
      return 0;
    }
    await this.kv.hSet(keys.sets(), fieldValues);
    return count;
  }

  /** Looks up a single "<number>-<variant>" entry from the shared inventory. */
  async getSet(number: string | number, variant: number): Promise<SetEntry | undefined> {
    return decodeEntry(await this.kv.hGet(keys.sets(), setField(number, variant)));
  }

  /**
   * Batch-fetches a list of set references in one Redis `hMGet` round trip.
   * Returns a Map keyed by "<number>-<variant>" for every found entry.
   */
  async getSets(refs: ReadonlyArray<{ number: number; variant: number }>): Promise<Map<string, SetEntry>> {
    const result = new Map<string, SetEntry>();
    if (refs.length === 0) {
      return result;
    }
    const uniqueFields: string[] = [];
    const seen = new Set<string>();
    for (const ref of refs) {
      const field = setField(ref.number, ref.variant);
      if (!seen.has(field)) {
        seen.add(field);
        uniqueFields.push(field);
      }
    }
    const values = await this.kv.hMGet(keys.sets(), uniqueFields);
    for (let i = 0; i < uniqueFields.length; i++) {
      const entry = decodeEntry(values[i]);
      const field = uniqueFields[i];
      if (entry && field) {
        result.set(field, entry);
      }
    }
    return result;
  }

  /** Total number of set variants stored in the shared inventory hash. */
  async countSets(): Promise<number> {
    return this.kv.hLen(keys.sets());
  }

  /** Reads the persisted global Brickset sync state, if any. */
  async getSyncState(): Promise<SyncState | undefined> {
    const raw = await this.kv.get(keys.syncState());
    if (!raw) {
      return undefined;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<SyncState>;
      if (parsed.status !== 'idle' && parsed.status !== 'running' && parsed.status !== 'error') {
        return undefined;
      }
      return {
        status: parsed.status,
        pageNumber: typeof parsed.pageNumber === 'number' && parsed.pageNumber >= 1 ? parsed.pageNumber : 1,
        years: typeof parsed.years === 'string' ? parsed.years : '',
        startedAtMs: typeof parsed.startedAtMs === 'number' ? parsed.startedAtMs : 0,
        updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : 0,
        lastCompletedAtMs: typeof parsed.lastCompletedAtMs === 'number' ? parsed.lastCompletedAtMs : undefined,
        setsProcessed: typeof parsed.setsProcessed === 'number' ? parsed.setsProcessed : 0,
        pagesProcessed: typeof parsed.pagesProcessed === 'number' ? parsed.pagesProcessed : 0,
        totalMatches: typeof parsed.totalMatches === 'number' ? parsed.totalMatches : undefined,
        lastError: typeof parsed.lastError === 'string' ? parsed.lastError : undefined,
        lastErrorAtMs: typeof parsed.lastErrorAtMs === 'number' ? parsed.lastErrorAtMs : undefined,
        triggeredBy: typeof parsed.triggeredBy === 'string' ? parsed.triggeredBy : undefined,
      };
    } catch {
      return undefined;
    }
  }

  /** Persists the global Brickset sync state. */
  async saveSyncState(state: SyncState): Promise<void> {
    await this.kv.set(keys.syncState(), JSON.stringify(state));
  }
}

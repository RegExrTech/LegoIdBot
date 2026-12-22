/**
 * Outbound HTTPS client for the Brickset API v3 `getSets` endpoint.
 *
 * Requires `permissions.http.domains` to include `"brickset.com"` in devvit.json.
 */

import type { BricksetPort } from '../core/services';
import type { BricksetPage, BricksetSet } from '../core/types';

export const BRICKSET_GET_SETS_URL = 'https://brickset.com/api/v3.asmx/getSets';

/** Narrow slice of global `fetch` used here so unit tests can mock HTTP responses cleanly. */
export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

interface RawBricksetSet {
  number?: unknown;
  numberVariant?: unknown;
  name?: unknown;
  collections?: {
    ownedBy?: unknown;
  } | null;
}

interface RawBricksetResponse {
  status?: unknown;
  message?: unknown;
  matches?: unknown;
  sets?: unknown;
}

function normalizeSet(raw: RawBricksetSet): BricksetSet | undefined {
  const number =
    typeof raw.number === 'string'
      ? raw.number.trim()
      : typeof raw.number === 'number' && Number.isFinite(raw.number)
        ? String(raw.number)
        : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!number || !name) {
    return undefined;
  }
  const variant =
    typeof raw.numberVariant === 'number' && Number.isInteger(raw.numberVariant) && raw.numberVariant >= 1
      ? raw.numberVariant
      : 1;
  const rawOwnedBy = raw.collections && typeof raw.collections === 'object' ? raw.collections.ownedBy : undefined;
  const ownedBy = typeof rawOwnedBy === 'number' && Number.isFinite(rawOwnedBy) ? rawOwnedBy : 0;
  return { number, variant, name, ownedBy };
}

export function createBricksetPort(fetchFn: FetchLike = fetch): BricksetPort {
  return {
    async getSetsPage({ apiKey, pageNumber, pageSize, years }): Promise<BricksetPage> {
      const params = JSON.stringify({ pageSize, pageNumber, year: years });
      const query = new URLSearchParams({
        apiKey,
        userHash: '',
        params,
      });
      const response = await fetchFn(`${BRICKSET_GET_SETS_URL}?${query.toString()}`, {
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        // Never include the query string (which holds `apiKey`) in error messages.
        throw new Error(`HTTP ${response.status} from brickset.com getSets (page ${pageNumber})`);
      }

      const rawText = await response.text();
      let payload: RawBricksetResponse | null;
      try {
        payload = JSON.parse(rawText) as RawBricksetResponse | null;
      } catch {
        throw new Error(`Invalid JSON response from brickset.com getSets (page ${pageNumber})`);
      }
      if (!payload || typeof payload !== 'object') {
        throw new Error(`Unexpected empty JSON response from brickset.com (page ${pageNumber})`);
      }
      if (payload.status !== undefined && payload.status !== 'success') {
        const apiMessage = typeof payload.message === 'string' && payload.message ? payload.message : String(payload.status);
        throw new Error(`Brickset API error: ${apiMessage}`);
      }
      if (!Array.isArray(payload.sets)) {
        throw new Error(`Brickset API response missing sets array (page ${pageNumber})`);
      }

      const sets: BricksetSet[] = [];
      for (const item of payload.sets) {
        if (item && typeof item === 'object') {
          const normalized = normalizeSet(item as RawBricksetSet);
          if (normalized) {
            sets.push(normalized);
          }
        }
      }

      const matches = typeof payload.matches === 'number' && Number.isFinite(payload.matches) ? payload.matches : undefined;
      return { sets, matches };
    },
  };
}

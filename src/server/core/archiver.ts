/**
 * Daily Brickset inventory archiver, adapted for Devvit's 30-second execution
 * window and multi-subreddit Global Redis architecture.
 *
 * Key differences from `brickset_archiver.py`:
 *   - Every installed subreddit runs the hourly cron task, so a Global Redis
 *     lock and persisted `SyncState` ensure Brickset is only queried once per
 *     24 hours across the entire app (protecting Brickset's ~100 req/day quota).
 *   - A full Brickset sweep is ~45-50 pages of 500 sets and takes longer than
 *     Devvit's 30s serverless timeout. Each invocation fetches pages until
 *     `WORK_BUDGET_MS` (~18s), saves progress after every page, and signals
 *     `needsContinuation: true` so `main.ts` schedules the next step 1s later.
 */

import {
  BRICKSET_MAX_PAGES,
  BRICKSET_PAGE_SIZE,
  BRICKSET_START_YEAR,
  ERROR_COOLDOWN_MS,
  RATE_LIMIT_COOLDOWN_MS,
  RESUME_WINDOW_MS,
  STALE_SYNC_MS,
  SYNC_INTERVAL_MS,
  SYNC_LOCK_TTL_MS,
  WORK_BUDGET_MS,
} from './constants';
import { LOCKED, withLock } from './locks';
import type { Services } from './services';
import type { SyncState, SyncStepResult } from './types';
import { errorMessage, formatElapsed } from './util';

/**
 * Builds the descending comma-separated year filter passed to Brickset's `getSets`.
 * Includes `currentYear + 1` so upcoming next-year sets listed late in the year are indexed too.
 */
export function buildYearsList(currentYear: number): string {
  const years: string[] = [];
  for (let year = currentYear + 1; year >= BRICKSET_START_YEAR; year--) {
    years.push(String(year));
  }
  return years.join(',');
}

/** True when an error looks like Brickset's daily API quota or HTTP 429 rate limit. */
export function isRateLimitError(message: string): boolean {
  return /api limit|rate limit|limit exceeded|too many requests|http 429/i.test(message);
}

/** Checks whether a non-forced sync should skip based on persisted Global Redis state. */
function skipReasonForState(state: SyncState | undefined, nowMs: number): string | undefined {
  if (!state) {
    return undefined;
  }
  if (state.status === 'idle' && state.lastCompletedAtMs !== undefined) {
    if (nowMs - state.lastCompletedAtMs < SYNC_INTERVAL_MS) {
      return 'fresh';
    }
  }
  if (state.status === 'running' && nowMs - state.updatedAtMs < STALE_SYNC_MS) {
    return 'in_progress';
  }
  if (state.status === 'error' && state.lastErrorAtMs !== undefined) {
    const cooldown = isRateLimitError(state.lastError ?? '') ? RATE_LIMIT_COOLDOWN_MS : ERROR_COOLDOWN_MS;
    if (nowMs - state.lastErrorAtMs < cooldown) {
      return 'error_cooldown';
    }
  }
  return undefined;
}

export interface RunSyncOptions {
  /** Start a brand-new sync from page 1 even if the DB was synced recently (admin menu action). */
  force?: boolean;
  /** Continuation scheduled by a previous step: allowed to run immediately while `status === 'running'`. */
  continuation?: boolean;
  /** Username or label recorded on the sync state for status reporting. */
  triggeredBy?: string;
  /** Override the default work budget (primarily for unit tests). */
  budgetMs?: number;
}

/**
 * Advances the global Brickset archive by up to one work budget (~18 seconds).
 * Safe to call concurrently from many installed subreddits.
 */
export async function runSyncStep(s: Services, options: RunSyncOptions = {}): Promise<SyncStepResult> {
  const apiKey = s.global.bricksetApiKey;
  if (!apiKey) {
    s.log.warn('Brickset sync skipped: global setting bricksetApiKey is not configured.');
    return { action: 'skipped', reason: 'missing_api_key', pagesFetched: 0, setsUpserted: 0, needsContinuation: false };
  }

  const force = options.force === true;
  const continuation = options.continuation === true;
  const budgetMs = options.budgetMs ?? WORK_BUDGET_MS;

  // Fast pre-lock check: most hourly ticks across installed subreddits exit here in 1 Redis read.
  if (!force && !continuation) {
    const existing = await s.db.getSyncState();
    const skip = skipReasonForState(existing, s.now());
    if (skip) {
      return { action: 'skipped', reason: skip, pagesFetched: 0, setsUpserted: 0, needsContinuation: false, state: existing };
    }
  }

  const lockResult = await withLock(s.kv, 'sync', { ttlMs: SYNC_LOCK_TTL_MS, now: s.now }, async (): Promise<SyncStepResult> => {
    const nowMs = s.now();
    const existing = await s.db.getSyncState();

    if (continuation && (!existing || existing.status !== 'running')) {
      return {
        action: 'skipped',
        reason: 'not_running',
        pagesFetched: 0,
        setsUpserted: 0,
        needsContinuation: false,
        state: existing,
      };
    }

    if (!force && !continuation) {
      const skip = skipReasonForState(existing, nowMs);
      if (skip) {
        return {
          action: 'skipped',
          reason: skip,
          pagesFetched: 0,
          setsUpserted: 0,
          needsContinuation: false,
          state: existing,
        };
      }
    }

    const canResumeStalled = !force && existing?.status === 'running' && Boolean(existing.years);
    const canResumeError =
      !force &&
      !continuation &&
      existing?.status === 'error' &&
      Boolean(existing.years) &&
      nowMs - existing.startedAtMs < RESUME_WINDOW_MS &&
      !isRateLimitError(existing.lastError ?? '');

    const resuming = continuation || canResumeStalled || canResumeError;
    const state: SyncState =
      resuming && existing
        ? {
            ...existing,
            status: 'running',
            updatedAtMs: nowMs,
            lastError: undefined,
            lastErrorAtMs: undefined,
          }
        : {
            status: 'running',
            pageNumber: 1,
            years: buildYearsList(new Date(nowMs).getUTCFullYear()),
            startedAtMs: nowMs,
            updatedAtMs: nowMs,
            lastCompletedAtMs: existing?.lastCompletedAtMs,
            setsProcessed: 0,
            pagesProcessed: 0,
            totalMatches: undefined,
            lastError: undefined,
            lastErrorAtMs: undefined,
            triggeredBy: options.triggeredBy ?? `cron (${s.currentSub})`,
          };

    await s.db.saveSyncState(state);

    const deadline = s.now() + budgetMs;
    let pagesFetched = 0;
    let setsUpserted = 0;

    try {
      while (state.pageNumber <= BRICKSET_MAX_PAGES) {
        // Always fetch at least one page per step, then respect the execution budget.
        if (pagesFetched > 0 && s.now() >= deadline) {
          break;
        }

        const page = await s.brickset.getSetsPage({
          apiKey,
          pageNumber: state.pageNumber,
          pageSize: BRICKSET_PAGE_SIZE,
          years: state.years,
        });
        const upserted = await s.db.upsertSets(page.sets);

        pagesFetched++;
        setsUpserted += upserted;
        state.pagesProcessed++;
        state.setsProcessed += upserted;
        state.updatedAtMs = s.now();
        if (page.matches !== undefined) {
          state.totalMatches = page.matches;
        }

        const reachedEnd =
          page.sets.length === 0 ||
          page.sets.length < BRICKSET_PAGE_SIZE ||
          (page.matches !== undefined && state.pageNumber * BRICKSET_PAGE_SIZE >= page.matches) ||
          state.pageNumber >= BRICKSET_MAX_PAGES;

        if (reachedEnd) {
          state.status = 'idle';
          state.lastCompletedAtMs = state.updatedAtMs;
          await s.db.saveSyncState(state);
          s.log.info(
            `Brickset sync completed: ${state.setsProcessed} sets across ${state.pagesProcessed} pages.`,
          );
          return {
            action: 'completed',
            pagesFetched,
            setsUpserted,
            needsContinuation: false,
            state,
          };
        }

        state.pageNumber++;
        await s.db.saveSyncState(state);
      }

      s.log.info(
        `Brickset sync progress: page ${state.pageNumber} next (${state.setsProcessed} sets processed so far).`,
      );
      return {
        action: resuming ? 'continued' : 'started',
        pagesFetched,
        setsUpserted,
        needsContinuation: true,
        state,
      };
    } catch (error) {
      const message = errorMessage(error);
      state.status = 'error';
      state.lastError = message;
      state.lastErrorAtMs = s.now();
      state.updatedAtMs = state.lastErrorAtMs;
      await s.db.saveSyncState(state);
      s.log.error(`Brickset sync failed on page ${state.pageNumber}: ${message}`);
      return {
        action: 'error',
        reason: message,
        pagesFetched,
        setsUpserted,
        needsContinuation: false,
        state,
      };
    }
  });

  if (lockResult === LOCKED) {
    return { action: 'skipped', reason: 'locked', pagesFetched: 0, setsUpserted: 0, needsContinuation: false };
  }
  return lockResult;
}

/** Human-readable database and sync status report shown in the moderator menu. */
export function describeSyncStatus(
  state: SyncState | undefined,
  totalSets: number,
  hasApiKey: boolean,
  nowMs: number,
): string {
  const lines: string[] = [
    `Sets in global Redis: ${totalSets.toLocaleString('en-US')}`,
    `Brickset API key: ${hasApiKey ? 'configured' : 'NOT CONFIGURED (set global setting bricksetApiKey)'}`,
  ];

  if (!state) {
    lines.push('Sync status: never synced yet.');
    return lines.join('\n');
  }

  lines.push(`Sync status: ${state.status}`);
  if (state.lastCompletedAtMs !== undefined) {
    lines.push(
      `Last completed sync: ${new Date(state.lastCompletedAtMs).toISOString()} (${formatElapsed(state.lastCompletedAtMs, nowMs)})`,
    );
  } else {
    lines.push('Last completed sync: never');
  }

  if (state.status === 'running') {
    const target = state.totalMatches !== undefined ? ` / ~${state.totalMatches.toLocaleString('en-US')}` : '';
    lines.push(
      `Current run: page ${state.pageNumber} (${state.setsProcessed.toLocaleString('en-US')}${target} sets processed, updated ${formatElapsed(state.updatedAtMs, nowMs)})`,
    );
  }

  if (state.triggeredBy) {
    lines.push(`Last triggered by: ${state.triggeredBy}`);
  }

  if (state.lastError) {
    const when = state.lastErrorAtMs !== undefined ? ` (${formatElapsed(state.lastErrorAtMs, nowMs)})` : '';
    lines.push(`Last error${when}: ${state.lastError}`);
  }

  return lines.join('\n');
}

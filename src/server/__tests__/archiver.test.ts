import assert from 'node:assert/strict';
import test from 'node:test';

import { buildYearsList, describeSyncStatus, isRateLimitError, runSyncStep } from '../core/archiver';
import {
  BRICKSET_PAGE_SIZE,
  ERROR_COOLDOWN_MS,
  RATE_LIMIT_COOLDOWN_MS,
  STALE_SYNC_MS,
  SYNC_INTERVAL_MS,
} from '../core/constants';
import { acquireLock } from '../core/locks';
import type { BricksetSet } from '../core/types';
import { createBricksetPort } from '../devvit/brickset';
import { createTestHarness } from './fakes';

function makeSets(start: number, count: number): BricksetSet[] {
  const out: BricksetSet[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      number: String(start + i),
      variant: 1,
      name: `LEGO Set ${start + i}`,
      ownedBy: 50,
    });
  }
  return out;
}

test('buildYearsList builds descending years from currentYear + 1 down to 1940', () => {
  const years = buildYearsList(2026).split(',');
  assert.equal(years[0], '2027');
  assert.equal(years[1], '2026');
  assert.equal(years[years.length - 1], '1940');
  assert.equal(years.length, 2027 - 1940 + 1);
});

test('runSyncStep completes a multi-page archive and skips subsequent daily checks until 23h pass', async () => {
  const page1 = makeSets(10000, BRICKSET_PAGE_SIZE);
  const page2 = makeSets(20000, 120);
  const h = createTestHarness({ pages: [page1, page2], totalMatches: BRICKSET_PAGE_SIZE + 120 });

  const first = await runSyncStep(h.services);
  assert.equal(first.action, 'completed');
  assert.equal(first.pagesFetched, 2);
  assert.equal(first.setsUpserted, 620);
  assert.equal(first.needsContinuation, false);
  assert.equal(await h.services.db.countSets(), 620);
  assert.equal(h.brickset.calls.length, 2);

  // Another installed subreddit's cron fires 1 hour later -> skipped without touching Brickset.
  h.advance(60 * 60 * 1000);
  const skipped = await runSyncStep(h.services);
  assert.equal(skipped.action, 'skipped');
  assert.equal(skipped.reason, 'fresh');
  assert.equal(h.brickset.calls.length, 2);

  // After 23 hours, the next daily sync runs and updates names/ownedBy.
  h.advance(SYNC_INTERVAL_MS);
  page2[0] = { number: '20000', variant: 1, name: 'Renamed Set', ownedBy: 999 };
  const daily = await runSyncStep(h.services);
  assert.equal(daily.action, 'completed');
  assert.equal(h.brickset.calls.length, 4);
  assert.deepEqual(await h.services.db.getSet(20000, 1), { name: 'Renamed Set', ownedBy: 999 });
});

test('runSyncStep stops without an extra API call when total matches is an exact multiple of pageSize', async () => {
  const page1 = makeSets(10000, BRICKSET_PAGE_SIZE);
  const h = createTestHarness({ pages: [page1], totalMatches: BRICKSET_PAGE_SIZE });

  const res = await runSyncStep(h.services);
  assert.equal(res.action, 'completed');
  assert.equal(res.pagesFetched, 1);
  assert.equal(h.brickset.calls.length, 1);
});

test('runSyncStep chunks across multiple continuation invocations when work budget is reached', async () => {
  const page1 = makeSets(10000, BRICKSET_PAGE_SIZE);
  const page2 = makeSets(20000, BRICKSET_PAGE_SIZE);
  const page3 = makeSets(30000, 25);
  const h = createTestHarness();
  const pages = [page1, page2, page3];
  h.brickset.handler = async ({ pageNumber }) => {
    // Each fetch takes 10 seconds; budget is 15 seconds so step 1 fetches 2 pages, step 2 fetches page 3.
    h.advance(10_000);
    return { sets: pages[pageNumber - 1] ?? [] };
  };

  const step1 = await runSyncStep(h.services, { budgetMs: 15_000 });
  assert.equal(step1.action, 'started');
  assert.equal(step1.pagesFetched, 2);
  assert.equal(step1.needsContinuation, true);
  assert.equal((await h.services.db.getSyncState())?.pageNumber, 3);

  // A concurrent non-continuation hourly cron from another sub sees status=running and skips.
  const otherSub = await runSyncStep(h.services);
  assert.equal(otherSub.action, 'skipped');
  assert.equal(otherSub.reason, 'in_progress');

  // Continuation step finishes page 3.
  const step2 = await runSyncStep(h.services, { continuation: true, budgetMs: 15_000 });
  assert.equal(step2.action, 'completed');
  assert.equal(step2.pagesFetched, 1);
  assert.equal(step2.needsContinuation, false);
  assert.equal(await h.services.db.countSets(), 1025);
});

test('runSyncStep resumes stalled running syncs and transient errors from the saved page', async () => {
  const page1 = makeSets(10000, BRICKSET_PAGE_SIZE);
  const page2 = makeSets(20000, 50);
  const h = createTestHarness();
  let failPage2 = true;
  h.brickset.handler = async ({ pageNumber }) => {
    if (pageNumber === 1) {
      return { sets: page1 };
    }
    if (pageNumber === 2 && failPage2) {
      throw new Error('HTTP 502 from brickset.com getSets (page 2)');
    }
    return { sets: page2 };
  };

  const errStep = await runSyncStep(h.services);
  assert.equal(errStep.action, 'error');
  assert.equal((await h.services.db.getSyncState())?.pageNumber, 2);

  // Still in transient error cooldown 10 minutes later.
  h.advance(10 * 60 * 1000);
  const cooling = await runSyncStep(h.services);
  assert.equal(cooling.action, 'skipped');
  assert.equal(cooling.reason, 'error_cooldown');

  // After 1 hour cooldown, resumes directly at page 2 without re-fetching page 1!
  failPage2 = false;
  h.advance(ERROR_COOLDOWN_MS);
  const resumed = await runSyncStep(h.services);
  assert.equal(resumed.action, 'completed');
  assert.equal(resumed.pagesFetched, 1);
  assert.deepEqual(
    h.brickset.calls.map((c) => c.pageNumber),
    [1, 2, 2],
  );
  assert.equal(await h.services.db.countSets(), 550);
});

test('runSyncStep applies 23-hour cooldown on Brickset API limit errors and allows forced admin override', async () => {
  const h = createTestHarness();
  let failQuota = true;
  h.brickset.handler = async () => {
    if (failQuota) {
      throw new Error('Brickset API error: API limit exceeded');
    }
    return { sets: makeSets(75192, 1) };
  };

  assert.equal(isRateLimitError('Brickset API error: API limit exceeded'), true);
  const errStep = await runSyncStep(h.services);
  assert.equal(errStep.action, 'error');

  // Still skipped after 2 hours (longer than normal 1h transient cooldown).
  h.advance(2 * 60 * 60 * 1000);
  const skipped = await runSyncStep(h.services);
  assert.equal(skipped.action, 'skipped');
  assert.equal(skipped.reason, 'error_cooldown');

  // Forced manual sync bypasses cooldown and succeeds.
  failQuota = false;
  const forced = await runSyncStep(h.services, { force: true, triggeredBy: 'u/regexr' });
  assert.equal(forced.action, 'completed');

  // Also check stale running recovery and lock contention.
  await h.services.db.saveSyncState({
    status: 'running',
    pageNumber: 1,
    years: '2026',
    startedAtMs: h.getNow() - STALE_SYNC_MS - 5000,
    updatedAtMs: h.getNow() - STALE_SYNC_MS - 5000,
    setsProcessed: 0,
    pagesProcessed: 0,
  });
  const lockToken = await acquireLock(h.kv, 'sync', 60_000, h.getNow());
  assert.ok(lockToken);
  const locked = await runSyncStep(h.services);
  assert.equal(locked.action, 'skipped');
  assert.equal(locked.reason, 'locked');

  // After lock expires, stale running sync resumes automatically.
  h.advance(61_000);
  const recovered = await runSyncStep(h.services);
  assert.equal(recovered.action, 'completed');

  // Confirm rate limit cooldown duration is respected after error.
  failQuota = true;
  await runSyncStep(h.services, { force: true });
  h.advance(RATE_LIMIT_COOLDOWN_MS + 1000);
  failQuota = false;
  const afterRateLimit = await runSyncStep(h.services);
  assert.equal(afterRateLimit.action, 'completed');
});

test('runSyncStep skips cleanly when bricksetApiKey is missing', async () => {
  const h = createTestHarness({ global: { bricksetApiKey: '' } });
  const res = await runSyncStep(h.services);
  assert.equal(res.action, 'skipped');
  assert.equal(res.reason, 'missing_api_key');
  assert.equal(h.brickset.calls.length, 0);
  assert.match(describeSyncStatus(undefined, 0, false, h.getNow()), /NOT CONFIGURED/);
});

test('createBricksetPort parses valid responses and never leaks apiKey on HTTP errors', async () => {
  let requestedUrl = '';
  const okClient = createBricksetPort(async (url) => {
    requestedUrl = url;
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          status: 'success',
          matches: 2,
          sets: [
            { number: '75192', numberVariant: 1, name: 'Millennium Falcon', collections: { ownedBy: 25000 } },
            { number: '10300', numberVariant: 1, name: 'Time Machine', collections: null },
          ],
        }),
    };
  });

  const page = await okClient.getSetsPage({
    apiKey: 'SECRET-KEY-123',
    pageNumber: 1,
    pageSize: 500,
    years: '2026,2025',
  });
  assert.ok(requestedUrl.startsWith('https://brickset.com/api/v3.asmx/getSets?'));
  assert.ok(requestedUrl.includes('apiKey=SECRET-KEY-123'));
  assert.deepEqual(page, {
    matches: 2,
    sets: [
      { number: '75192', variant: 1, name: 'Millennium Falcon', ownedBy: 25000 },
      { number: '10300', variant: 1, name: 'Time Machine', ownedBy: 0 },
    ],
  });

  const failClient = createBricksetPort(async () => ({
    ok: false,
    status: 503,
    text: async () => '',
  }));
  await assert.rejects(
    () => failClient.getSetsPage({ apiKey: 'SECRET-KEY-123', pageNumber: 3, pageSize: 500, years: '2026' }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /HTTP 503/);
      assert.ok(!err.message.includes('SECRET-KEY-123'));
      return true;
    },
  );

  const apiErrClient = createBricksetPort(async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ status: 'error', message: 'API limit exceeded' }),
  }));
  await assert.rejects(
    () => apiErrClient.getSetsPage({ apiKey: 'SECRET-KEY-123', pageNumber: 1, pageSize: 500, years: '2026' }),
    /Brickset API error: API limit exceeded/,
  );

  const htmlErrClient = createBricksetPort(async () => ({
    ok: true,
    status: 200,
    text: async () => '<html>Maintenance</html>',
  }));
  await assert.rejects(
    () => htmlErrClient.getSetsPage({ apiKey: 'SECRET-KEY-123', pageNumber: 1, pageSize: 500, years: '2026' }),
    /Invalid JSON response/,
  );
});

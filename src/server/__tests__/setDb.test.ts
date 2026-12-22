import assert from 'node:assert/strict';
import test from 'node:test';

import { SetDb } from '../db/setDb';
import { FakeKV } from './fakes';

test('SetDb upserts, fetches single and batched sets, and preserves untouched sets', async () => {
  const kv = new FakeKV(() => 1000);
  const db = new SetDb(kv);

  const inserted = await db.upsertSets([
    { number: '75192', variant: 1, name: 'Millennium Falcon', ownedBy: 20000 },
    { number: '75192', variant: 2, name: 'Millennium Falcon (Alt)', ownedBy: 10 },
    { number: '', variant: 1, name: 'Invalid Empty Number', ownedBy: 100 },
  ]);
  assert.equal(inserted, 2);
  assert.equal(await db.countSets(), 2);

  // Update variant 1 while preserving variant 2
  await db.upsertSets([{ number: '75192', variant: 1, name: 'UCS Millennium Falcon', ownedBy: 25000 }]);
  assert.deepEqual(await db.getSet('75192', 1), { name: 'UCS Millennium Falcon', ownedBy: 25000 });
  assert.deepEqual(await db.getSet('75192', 2), { name: 'Millennium Falcon (Alt)', ownedBy: 10 });

  // Batch lookup deduplicates fields and omits missing sets
  const batch = await db.getSets([
    { number: 75192, variant: 1 },
    { number: 75192, variant: 1 },
    { number: 99999, variant: 1 },
  ]);
  assert.equal(batch.size, 1);
  assert.deepEqual(batch.get('75192-1'), { name: 'UCS Millennium Falcon', ownedBy: 25000 });
});

test('SetDb round-trips SyncState cleanly', async () => {
  const kv = new FakeKV(() => 5000);
  const db = new SetDb(kv);

  assert.equal(await db.getSyncState(), undefined);
  await db.saveSyncState({
    status: 'running',
    pageNumber: 7,
    years: '2027,2026',
    startedAtMs: 1000,
    updatedAtMs: 5000,
    setsProcessed: 3000,
    pagesProcessed: 6,
    totalMatches: 22000,
    triggeredBy: 'u/regexr',
  });

  const loaded = await db.getSyncState();
  assert.equal(loaded?.status, 'running');
  assert.equal(loaded?.pageNumber, 7);
  assert.equal(loaded?.totalMatches, 22000);
  assert.equal(loaded?.triggeredBy, 'u/regexr');
});

import assert from 'node:assert/strict';
import test from 'node:test';

import { processSubmission } from '../core/processor';
import { createTestHarness } from './fakes';

test('processSubmission replies to a comment with matching sets in first-seen order', async () => {
  const h = createTestHarness();
  await h.services.db.upsertSets([
    { number: '75192', variant: 1, name: 'Millennium Falcon', ownedBy: 25000 },
    { number: '10300', variant: 1, name: 'Back to the Future Time Machine', ownedBy: 12000 },
    { number: '99999', variant: 1, name: 'Obscure Promo', ownedBy: 5 },
  ]);

  const result = await processSubmission(h.services, {
    id: 't1_abc123',
    kind: 'comment',
    authorName: 'LegoFan',
    body: 'I just built 10300 and 75192-1! Also checked 99999 and 10300 again.',
  });

  assert.equal(result.replied, true);
  assert.deepEqual(result.matchedSets, ['10300-1', '75192-1']);
  assert.equal(h.reddit.replies.length, 1);
  assert.equal(h.reddit.replies[0]?.parentId, 't1_abc123');
  assert.equal(
    h.reddit.replies[0]?.text,
    [
      '[10300-1: Back to the Future Time Machine](https://brickset.com/sets/10300-1) [[Photo]](https://images.brickset.com/sets/images/10300-1.jpg)',
      '[75192-1: Millennium Falcon](https://brickset.com/sets/75192-1) [[Photo]](https://images.brickset.com/sets/images/75192-1.jpg)',
    ].join('\n\n'),
  );
});

test('processSubmission replies to a post combining title and selftext', async () => {
  const h = createTestHarness();
  await h.services.db.upsertSets([
    { number: '21325', variant: 1, name: 'Medieval Blacksmith', ownedBy: 15000 },
    { number: '10305', variant: 1, name: "Lion Knights' Castle", ownedBy: 11000 },
  ]);

  const result = await processSubmission(h.services, {
    id: 't3_post1',
    kind: 'post',
    authorName: 'CastleBuilder',
    body: 'Review of 21325 Looks great next to 10305!',
  });

  assert.equal(result.replied, true);
  assert.deepEqual(result.matchedSets, ['21325-1', '10305-1']);
  assert.equal(h.reddit.replies[0]?.parentId, 't3_post1');
});

test('processSubmission ignores built-in bots, the app account, and custom ignored users', async () => {
  const h = createTestHarness({
    appUsername: 'LegoIdBot_Dev',
    subreddit: { ignoredUsers: ['custombot'] },
  });
  await h.services.db.upsertSets([{ number: '75192', variant: 1, name: 'Millennium Falcon', ownedBy: 25000 }]);

  for (const authorName of ['AutoModerator', 'LegoIdBot', 'LegoLinkBot', 'legoidbot_dev', 'CustomBot', '[deleted]', '']) {
    const result = await processSubmission(h.services, {
      id: `t1_${authorName || 'empty'}`,
      kind: 'comment',
      authorName,
      body: '75192',
    });
    assert.equal(result.replied, false, `expected ${authorName} to be ignored`);
    assert.equal(result.reason, 'ignored_author');
  }
  assert.equal(h.reddit.replies.length, 0);
});

test('processSubmission ignores Part Identification Mega Thread and custom phrases', async () => {
  const h = createTestHarness({
    subreddit: { ignoredPhrases: ['part identification mega thread', 'skip me'] },
  });
  await h.services.db.upsertSets([{ number: '75192', variant: 1, name: 'Millennium Falcon', ownedBy: 25000 }]);

  const r1 = await processSubmission(h.services, {
    id: 't3_mega',
    kind: 'post',
    authorName: 'ModUser',
    body: 'Weekly Part Identification Mega Thread - 75192',
  });
  assert.equal(r1.reason, 'ignored_phrase');

  const r2 = await processSubmission(h.services, {
    id: 't1_custom',
    kind: 'comment',
    authorName: 'SomeUser',
    body: 'Please SKIP ME when mentioning 75192',
  });
  assert.equal(r2.reason, 'ignored_phrase');
  assert.equal(h.reddit.replies.length, 0);
});

test('processSubmission deduplicates duplicate trigger deliveries for the same thing ID', async () => {
  const h = createTestHarness();
  await h.services.db.upsertSets([{ number: '75192', variant: 1, name: 'Millennium Falcon', ownedBy: 25000 }]);

  const input = { id: 't1_dup1', kind: 'comment' as const, authorName: 'UserA', body: '75192' };
  const first = await processSubmission(h.services, input);
  const second = await processSubmission(h.services, input);

  assert.equal(first.replied, true);
  assert.equal(second.replied, false);
  assert.equal(second.reason, 'already_replied');
  assert.equal(h.reddit.replies.length, 1);
});

test('processSubmission avoids Redis calls when no candidates exist and avoids writes when nothing matches', async () => {
  const h = createTestHarness();
  h.kv.reads = 0;
  h.kv.writes = 0;

  const noCandidates = await processSubmission(h.services, {
    id: 't1_plain',
    kind: 'comment',
    authorName: 'UserA',
    body: 'Great build from 2024, cost $150 with 500 pieces!',
  });
  assert.equal(noCandidates.reason, 'no_candidates');
  assert.equal(h.kv.reads, 0);
  assert.equal(h.kv.writes, 0);

  const noMatches = await processSubmission(h.services, {
    id: 't1_miss',
    kind: 'comment',
    authorName: 'UserA',
    body: 'Set 88888 is not in Brickset',
  });
  assert.equal(noMatches.reason, 'no_matches');
  assert.equal(h.kv.reads, 1);
  assert.equal(h.kv.writes, 0);
});

test('processSubmission respects subreddit feature toggles, deleted/spam flags, and reply failures', async () => {
  const h = createTestHarness({
    subreddit: { replyToComments: false, replyToPosts: true, minOwnedBy: 100 },
  });
  await h.services.db.upsertSets([
    { number: '75192', variant: 1, name: 'Millennium Falcon', ownedBy: 25000 },
    { number: '75193', variant: 1, name: 'Small Set', ownedBy: 50 },
  ]);

  const disabled = await processSubmission(h.services, {
    id: 't1_off',
    kind: 'comment',
    authorName: 'UserA',
    body: '75192',
  });
  assert.equal(disabled.reason, 'comments_disabled');

  const spam = await processSubmission(h.services, {
    id: 't3_spam',
    kind: 'post',
    authorName: 'UserA',
    body: '75192',
    spam: true,
  });
  assert.equal(spam.reason, 'deleted_or_spam');

  const belowThreshold = await processSubmission(h.services, {
    id: 't3_low',
    kind: 'post',
    authorName: 'UserA',
    body: '75193',
  });
  assert.equal(belowThreshold.reason, 'no_matches');

  h.reddit.replyError = new Error('RATELIMIT');
  const failed = await processSubmission(h.services, {
    id: 't3_err',
    kind: 'post',
    authorName: 'UserA',
    body: '75192',
  });
  assert.equal(failed.replied, false);
  assert.equal(failed.reason, 'reply_failed');
});

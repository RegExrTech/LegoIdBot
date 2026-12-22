import assert from 'node:assert/strict';
import test from 'node:test';

import { parseGlobalConfig, parseSubredditConfig, validateNonNegativeNumber } from '../core/config';

test('parseGlobalConfig normalizes usernames and applies defaults', () => {
  assert.deepEqual(parseGlobalConfig({}), {
    bricksetApiKey: '',
    adminUsernames: ['regexr'],
  });

  assert.deepEqual(
    parseGlobalConfig({
      bricksetApiKey: '  my-key  ',
      adminUsernames: 'u/RegExr, /u/SecondAdmin, regexr',
    }),
    {
      bricksetApiKey: 'my-key',
      adminUsernames: ['regexr', 'secondadmin'],
    },
  );
});

test('parseSubredditConfig applies legacy defaults and parses custom overrides', () => {
  assert.deepEqual(parseSubredditConfig({}), {
    replyToComments: true,
    replyToPosts: true,
    minOwnedBy: 15,
    ignoredUsers: [],
    ignoredPhrases: ['part identification mega thread'],
  });

  assert.deepEqual(
    parseSubredditConfig({
      replyToComments: false,
      replyToPosts: true,
      minOwnedBy: 0,
      ignoredUsers: 'u/BotOne, BotTwo',
      ignoredPhrases: 'Custom Thread\nAnother Phrase\n',
    }),
    {
      replyToComments: false,
      replyToPosts: true,
      minOwnedBy: 0,
      ignoredUsers: ['botone', 'bottwo'],
      ignoredPhrases: ['custom thread', 'another phrase'],
    },
  );

  // Explicit empty string clears ignoredPhrases rather than re-injecting default
  assert.deepEqual(parseSubredditConfig({ ignoredPhrases: '' }).ignoredPhrases, []);
});

test('validateNonNegativeNumber accepts 0 and positive integers, rejects negatives and decimals', () => {
  assert.equal(validateNonNegativeNumber(0).success, true);
  assert.equal(validateNonNegativeNumber(15).success, true);
  assert.equal(validateNonNegativeNumber('25').success, true);
  assert.equal(validateNonNegativeNumber(-1).success, false);
  assert.equal(validateNonNegativeNumber(1.5).success, false);
  assert.equal(validateNonNegativeNumber('abc').success, false);
});
